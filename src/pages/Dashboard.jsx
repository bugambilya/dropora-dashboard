import { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";

import {
  Package,
  CheckCircle2,
  Clock3,
  XCircle,
  Lock,
  ChevronRight,
  Moon,
  LoaderCircle,
  RefreshCw,
  DoorOpen,
  DoorClosed,
} from "lucide-react";

import {
  sendRemoteCommand,
  startMaintenance,
  stopMaintenance,
  requestDeviceMode,
  normalizeDeviceMode,
  connectLockerMqtt,
} from "../services/locker.jsx";

import { getDeliveries } from "../services/deliveryService";
import { getSleepEvents } from "../services/sleepEventService";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "";

function Dashboard({ darkMode }) {
  const navigate = useNavigate();

  // ======================================
  // BUTTON COOLDOWN (7 SECONDS)
  // ======================================

  const [cooldowns, setCooldowns] = useState({});
  const cooldownTimersRef = useRef({});

  const triggerCooldown = useCallback((buttonKey) => {
    setCooldowns((prev) => ({ ...prev, [buttonKey]: 7 }));

    if (cooldownTimersRef.current[buttonKey]) {
      clearInterval(cooldownTimersRef.current[buttonKey]);
    }

    cooldownTimersRef.current[buttonKey] = setInterval(() => {
      setCooldowns((prev) => {
        const current = prev[buttonKey] || 0;
        if (current <= 1) {
          clearInterval(cooldownTimersRef.current[buttonKey]);
          delete cooldownTimersRef.current[buttonKey];
          const updated = { ...prev };
          delete updated[buttonKey];
          return updated;
        }
        return { ...prev, [buttonKey]: current - 1 };
      });
    }, 1000);
  }, []);

  useEffect(() => {
    return () => {
      Object.values(cooldownTimersRef.current).forEach(clearInterval);
    };
  }, []);

  const isCoolingDown = (buttonKey) => Boolean(cooldowns[buttonKey]);
  const getCooldownSeconds = (buttonKey) => cooldowns[buttonKey] || 0;

  // ======================================
  // LOCKER STATE
  // ======================================

  const [lockers, setLockers] = useState([]);
  const [lockersLoading, setLockersLoading] = useState(true);
  const [lockersError, setLockersError] = useState("");

  const [telemetry, setTelemetry] = useState([]);
  const [telemetryLoading, setTelemetryLoading] = useState(false);
  const [telemetryError, setTelemetryError] = useState("");

  const [isControlling, setIsControlling] = useState(false);
  const [isChangingMode, setIsChangingMode] = useState(false);

  const [powerSavingOverride, setPowerSavingOverride] = useState(null);
  const [lockOverride, setLockOverride] = useState(null);
  const [deviceMode, setDeviceMode] = useState("NORMAL");

  const [controlError, setControlError] = useState("");
  const [controlMessage, setControlMessage] = useState("");

  const [remoteDraft, setRemoteDraft] = useState({
    doorLocked: null,
    powerSaving: null,
  });

  // ======================================
  // FETCH PAIRED LOCKERS
  // ======================================

  const fetchLockers = useCallback(async () => {
    try {
      setLockersLoading(true);
      setLockersError("");

      const token = localStorage.getItem("accessToken");

      if (!token) {
        throw new Error("Please log in to view your paired lockers.");
      }

      const response = await fetch(`${API_BASE}/api/locker/paired`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to load paired lockers.");
      }

      setLockers(Array.isArray(data.devices) ? data.devices : []);
    } catch (error) {
      console.error("Fetch lockers error:", error);
      setLockersError(error.message || "Unable to load lockers.");
    } finally {
      setLockersLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLockers();
  }, [fetchLockers]);

  const deviceUuid = lockers[0]?.device_uuid;

  // ======================================
  // INITIALIZE MQTT
  // ======================================

  useEffect(() => {
    if (!deviceUuid) return;

    let active = true;

    const initializeMqtt = async () => {
      try {
        const result = await connectLockerMqtt();

        if (active) {
          console.log("DROPORA MQTT initialized:", result);
        }
      } catch (error) {
        if (active) {
          console.error("MQTT initialization error:", error);
        }
      }
    };

    initializeMqtt();

    return () => {
      active = false;
    };
  }, [deviceUuid]);

  // ======================================
  // DEVICE MODE
  // ======================================

  const applyDeviceStatus = useCallback((response) => {
    const mode = normalizeDeviceMode(response);

    if (!mode) return;

    setDeviceMode(mode);

    if (mode === "SLEEP") {
      setPowerSavingOverride(true);
    } else if (mode === "NORMAL") {
      setPowerSavingOverride(false);
    }
  }, []);

  // ======================================
  // REQUEST DEVICE MODE
  // ======================================

  const [mqttStatusLoading, setMqttStatusLoading] = useState(false);
  const [mqttStatusError, setMqttStatusError] = useState("");

  const handleRequestStatus = async () => {
    triggerCooldown("requestStatus");

    if (!deviceUuid) {
      setMqttStatusError("Please pair a locker first.");
      return;
    }

    try {
      setMqttStatusLoading(true);
      setMqttStatusError("");

      const response = await requestDeviceMode();

      applyDeviceStatus(response);
    } catch (error) {
      console.error("MQTT status request error:", error);

      setMqttStatusError(
        error.message || "Unable to retrieve device status."
      );
    } finally {
      setMqttStatusLoading(false);
    }
  };

  // ======================================
  // INITIAL DEVICE MODE REQUEST
  // ======================================

  useEffect(() => {
    if (!deviceUuid) return;

    let active = true;

    const requestInitialStatus = async () => {
      try {
        const response = await requestDeviceMode();

        if (active) {
          applyDeviceStatus(response);
        }
      } catch (error) {
        if (active) {
          console.warn("Initial MQTT status request:", error.message);
        }
      }
    };

    requestInitialStatus();

    return () => {
      active = false;
    };
  }, [deviceUuid, applyDeviceStatus]);

  // ======================================
  // FETCH SAVED TELEMETRY
  // ======================================

  const fetchTelemetry = useCallback(async () => {
    if (!deviceUuid) {
      setTelemetry([]);
      return;
    }

    try {
      setTelemetryLoading(true);
      setTelemetryError("");

      const token = localStorage.getItem("accessToken");

      if (!token) {
        throw new Error("Please log in to view telemetry.");
      }

      const response = await fetch(
        `${API_BASE}/api/telemetry/${encodeURIComponent(
          deviceUuid
        )}?offset=0&limit=10`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to load telemetry data.");
      }

      const records = Array.isArray(data.telemetry)
        ? data.telemetry
        : [];

      const latestPayload = records[0]?.payload || {};

      setPowerSavingOverride((requestedMode) =>
        requestedMode !== null &&
        latestPayload.power_saving === requestedMode
          ? null
          : requestedMode
      );

      setLockOverride((requestedLock) =>
        requestedLock !== null &&
        latestPayload.solenoid_locked === requestedLock
          ? null
          : requestedLock
      );

      if (typeof latestPayload.power_saving === "boolean") {
        setDeviceMode((currentMode) => {
          if (currentMode === "MAINTENANCE") return currentMode;

          return latestPayload.power_saving ? "SLEEP" : "NORMAL";
        });
      }

      setTelemetry(records);
    } catch (error) {
      console.error("Fetch telemetry error:", error);
      setTelemetryError(error.message || "Unable to load telemetry.");
    } finally {
      setTelemetryLoading(false);
    }
  }, [deviceUuid]);

  useEffect(() => {
    if (!deviceUuid) {
      setTelemetry([]);
      return;
    }

    fetchTelemetry();

    const interval = setInterval(fetchTelemetry, 3000);

    return () => clearInterval(interval);
  }, [deviceUuid, fetchTelemetry]);

  // ======================================
  // DOOR EVENT HISTORY
  // ======================================

  const [doorEvents, setDoorEvents] = useState([]);
  const [doorLoading, setDoorLoading] = useState(false);
  const [doorError, setDoorError] = useState("");

  const [doorPagination, setDoorPagination] = useState({
    offset: 0,
    limit: 10,
    total: 0,
    has_more: false,
    next_offset: null,
  });

  const doorRequestRef = useRef(false);

  const fetchDoorEvents = useCallback(
    async (offset = 0, append = false) => {
      if (!deviceUuid) {
        setDoorEvents([]);
        setDoorError("");
        setDoorPagination({
          offset: 0,
          limit: 10,
          total: 0,
          has_more: false,
          next_offset: null,
        });
        return;
      }

      if (doorRequestRef.current) return;
      doorRequestRef.current = true;

      try {
        setDoorLoading(true);
        setDoorError("");

        const token = localStorage.getItem("accessToken");

        if (!token) {
          throw new Error("Please log in to view door event history.");
        }

        const response = await fetch(
          `${API_BASE}/api/telemetry/${encodeURIComponent(
            deviceUuid
          )}/door-events?offset=${offset}&limit=10`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
          }
        );

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || "Unable to load door event history.");
        }

        const events = Array.isArray(data.door_events)
          ? data.door_events
          : [];

        setDoorEvents((previous) => {
          if (!append) return events;

          const existingIds = new Set(
            previous.map((event) => event.id)
          );

          return [
            ...previous,
            ...events.filter((event) => !existingIds.has(event.id)),
          ];
        });

        setDoorPagination(
          data.pagination || {
            offset,
            limit: 10,
            total: events.length,
            has_more: false,
            next_offset: null,
          }
        );
      } catch (error) {
        console.error("Fetch door event history error:", error);

        setDoorError(
          error.message || "Unable to load door event history."
        );
      } finally {
        doorRequestRef.current = false;
        setDoorLoading(false);
      }
    },
    [deviceUuid]
  );

  useEffect(() => {
    if (!deviceUuid) {
      setDoorEvents([]);
      setDoorError("");

      setDoorPagination({
        offset: 0,
        limit: 10,
        total: 0,
        has_more: false,
        next_offset: null,
      });

      return;
    }

    fetchDoorEvents(0, false);

    const interval = setInterval(() => {
      fetchDoorEvents(0, false);
    }, 10000);

    return () => clearInterval(interval);
  }, [deviceUuid, fetchDoorEvents]);

  // ======================================
  // SLEEP HISTORY
  // ======================================

  const [sleepEvents, setSleepEvents] = useState([]);
  const [sleepLoading, setSleepLoading] = useState(false);
  const [sleepError, setSleepError] = useState("");

  const [sleepPagination, setSleepPagination] = useState({
    offset: 0,
    limit: 10,
    total: 0,
    has_more: false,
    next_offset: null,
  });

  const sleepRequestRef = useRef(false);

  const fetchSleepEvents = useCallback(
    async (offset = 0, append = false) => {
      if (!deviceUuid) {
        setSleepEvents([]);

        setSleepPagination({
          offset: 0,
          limit: 10,
          total: 0,
          has_more: false,
          next_offset: null,
        });

        return;
      }

      if (sleepRequestRef.current) return;

      sleepRequestRef.current = true;

      try {
        setSleepLoading(true);
        setSleepError("");

        const data = await getSleepEvents(deviceUuid, offset, 10);

        const events = Array.isArray(data.sleep_events)
          ? data.sleep_events
          : [];

        setSleepEvents((previous) => {
          if (!append) return events;

          const existingIds = new Set(
            previous.map((event) => event.id)
          );

          return [
            ...previous,
            ...events.filter((event) => !existingIds.has(event.id)),
          ];
        });

        setSleepPagination(
          data.pagination || {
            offset,
            limit: 10,
            total: events.length,
            has_more: false,
            next_offset: null,
          }
        );
      } catch (error) {
        console.error("Fetch sleep history error:", error);
        setSleepError(error.message || "Unable to load sleep history.");
      } finally {
        sleepRequestRef.current = false;
        setSleepLoading(false);
      }
    },
    [deviceUuid]
  );

  useEffect(() => {
    if (!deviceUuid) {
      setSleepEvents([]);
      setSleepError("");

      setSleepPagination({
        offset: 0,
        limit: 10,
        total: 0,
        has_more: false,
        next_offset: null,
      });

      return;
    }

    fetchSleepEvents(0, false);

    const interval = setInterval(() => {
      fetchSleepEvents(0, false);
    }, 10000);

    return () => clearInterval(interval);
  }, [deviceUuid, fetchSleepEvents]);

  const formatSleepDate = (date) => {
    if (!date) return "—";

    const parsed = new Date(date);

    if (Number.isNaN(parsed.getTime())) return "—";

    return parsed.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const formatSleepDuration = (seconds) => {
    if (
      seconds === null ||
      seconds === undefined ||
      !Number.isFinite(Number(seconds))
    ) {
      return "In progress";
    }

    const totalSeconds = Math.max(
      0,
      Math.floor(Number(seconds))
    );

    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const remainingSeconds = totalSeconds % 60;

    if (hours > 0) return `${hours}h ${minutes}m`;
    if (minutes > 0) return `${minutes}m ${remainingSeconds}s`;

    return `${remainingSeconds}s`;
  };

  // ======================================
  // LATEST TELEMETRY VALUES
  // ======================================

  const latestTelemetry = telemetry[0];
  const payload = latestTelemetry?.payload || {};

  const solenoidLocked = payload.solenoid_locked;
  const doorClosed = payload.door_closed;
  const powerSaving = payload.power_saving;

  const weight = payload.object_weight_g;
  const fillPercent = payload.box_fill_percent;

  const isLocked =
    lockOverride !== null
      ? lockOverride
      : solenoidLocked === true;

  const displayedPowerSaving =
    powerSavingOverride !== null
      ? powerSavingOverride
      : powerSaving === true;

  const requestedLock =
    remoteDraft.doorLocked !== null
      ? remoteDraft.doorLocked
      : isLocked;

  const requestedSleep =
    remoteDraft.powerSaving !== null
      ? remoteDraft.powerSaving
      : displayedPowerSaving;

  // ======================================
  // REMOTE CONTROL
  // ======================================

  const toggleRequestedLock = () => {
    triggerCooldown("toggleLock");
    setRemoteDraft((previous) => ({
      ...previous,
      doorLocked: !requestedLock,
    }));
  };

  const toggleRequestedSleep = () => {
    triggerCooldown("toggleSleep");
    setRemoteDraft((previous) => ({
      ...previous,
      powerSaving: !requestedSleep,
    }));
  };

  const handleRemoteRequest = async () => {
    triggerCooldown("sendRemote");

    if (!deviceUuid) {
      setControlError("Please pair a locker first.");
      return;
    }

    if (
      typeof solenoidLocked !== "boolean" &&
      lockOverride === null &&
      remoteDraft.doorLocked === null
    ) {
      setControlError("Waiting for valid locker lock telemetry.");
      return;
    }

    try {
      setIsControlling(true);
      setControlError("");
      setControlMessage("");

      const data = await sendRemoteCommand({
        deviceUuid,
        doorLocked: requestedLock,
        powerSaving: requestedSleep,
      });

      setLockOverride(requestedLock);
      setPowerSavingOverride(requestedSleep);

      setDeviceMode(
        requestedSleep ? "SLEEP" : "NORMAL"
      );

      setRemoteDraft({
        doorLocked: null,
        powerSaving: null,
      });

      setControlMessage(
        data?.message ||
          "Remote request acknowledged by the device."
      );

      fetchTelemetry();
    } catch (error) {
      console.error("Remote request error:", error);

      setControlError(
        error.message || "Unable to send remote request."
      );
    } finally {
      setIsControlling(false);
    }
  };

  // ======================================
  // MAINTENANCE CONTROL
  // ======================================

  const handleMaintenanceStart = async () => {
    triggerCooldown("maintenanceStart");

    if (!deviceUuid) {
      setControlError("Please pair a locker first.");
      return;
    }

    try {
      setIsChangingMode(true);
      setControlError("");
      setControlMessage("");

      const data = await startMaintenance(deviceUuid);

      setDeviceMode("MAINTENANCE");

      setControlMessage(
        data?.message || "Maintenance mode started."
      );
    } catch (error) {
      console.error("Maintenance start error:", error);

      setControlError(
        error.message || "Unable to start maintenance mode."
      );
    } finally {
      setIsChangingMode(false);
    }
  };

  const handleMaintenanceStop = async () => {
    triggerCooldown("maintenanceStop");

    if (!deviceUuid) {
      setControlError("Please pair a locker first.");
      return;
    }

    try {
      setIsChangingMode(true);
      setControlError("");
      setControlMessage("");

      const data = await stopMaintenance(deviceUuid);

      setDeviceMode("NORMAL");

      setControlMessage(
        data?.message || "Maintenance mode stopped."
      );
    } catch (error) {
      console.error("Maintenance stop error:", error);

      setControlError(
        error.message || "Unable to stop maintenance mode."
      );
    } finally {
      setIsChangingMode(false);
    }
  };

  // ======================================
  // PARCEL HISTORY
  // ======================================

  const [parcelHistory, setParcelHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");

  const fetchParcelHistory = useCallback(async () => {
    try {
      setHistoryLoading(true);
      setHistoryError("");

      const data = await getDeliveries();

      const deliveries = Array.isArray(data.deliveries)
        ? data.deliveries
        : [];

      const sortedDeliveries = [...deliveries].sort(
        (a, b) =>
          new Date(b.created_at || 0).getTime() -
          new Date(a.created_at || 0).getTime()
      );

      setParcelHistory(sortedDeliveries.slice(0, 4));
    } catch (error) {
      console.error("Dashboard parcel history error:", error);

      setHistoryError(
        error.message || "Unable to load parcel history."
      );

      setParcelHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchParcelHistory();
  }, [fetchParcelHistory]);

  const formatParcelDate = (date) => {
    if (!date) return "Date unavailable";

    const parsedDate = new Date(date);

    if (Number.isNaN(parsedDate.getTime())) {
      return "Date unavailable";
    }

    return parsedDate.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  };

  const getParcelStatus = (parcel) => {
    const status = String(
      parcel.status || "to_receive"
    ).toLowerCase();

    const statusConfig = {
      to_receive: {
        label: "Ready for Collection",
        type: "ready",
      },
      received: {
        label: "Collected",
        type: "collected",
      },
      cancelled: {
        label: "Cancelled",
        type: "cancelled",
      },
    };

    return (
      statusConfig[status] || {
        label: status
          .replaceAll("_", " ")
          .replace(/\b\w/g, (letter) => letter.toUpperCase()),
        type: "ready",
      }
    );
  };

  // ======================================
  // DASHBOARD UI
  // ======================================

  return (
    <div className={`dropora-dashboard ${darkMode ? "dark" : ""}`}>
      <div className="dropora-shell">

        {/* HEADER */}

        <header className="dropora-header">
          <div className="dropora-brand">DROPORA</div>
        </header>

        <h1 className="dropora-title">
          Smart Locker Dashboard
        </h1>

        {/* STATUS CARDS */}

        <section className="dropora-status-grid">
          <article className="dropora-status-card">
            <Lock size={19} className="dropora-card-icon" />

            <p>Locker Status</p>

            <strong>
              {typeof solenoidLocked !== "boolean" &&
              lockOverride === null
                ? "Waiting..."
                : isLocked
                ? "Locked"
                : "Unlocked"}
            </strong>
          </article>

          <article className="dropora-status-card">
            <Moon size={20} className="dropora-card-icon" />

            <p>Power Mode</p>

            <strong>
              {typeof powerSaving !== "boolean" &&
              powerSavingOverride === null
                ? "Waiting..."
                : displayedPowerSaving
                ? "Sleep"
                : "Normal"}
            </strong>
          </article>
        </section>

        {/* REMOTE CONTROL */}

        <section className="dropora-panel">
          <h2>Remote Control</h2>

          <button
            type="button"
            className="dropora-control-row"
            onClick={toggleRequestedLock}
            disabled={
              !deviceUuid ||
              isControlling ||
              isChangingMode ||
              isCoolingDown("toggleLock")
            }
          >
            <span>
              {requestedLock ? "Lock" : "Unlock"}
              {isCoolingDown("toggleLock")
                ? ` (${getCooldownSeconds("toggleLock")}s)`
                : ""}
            </span>

            <span
              className={`dropora-state-pill ${
                requestedLock ? "active" : "inactive"
              }`}
            >
              {requestedLock ? "Locked" : "Unlocked"}
            </span>
          </button>

          <button
            type="button"
            className="dropora-control-row"
            onClick={toggleRequestedSleep}
            disabled={
              !deviceUuid ||
              isControlling ||
              isChangingMode ||
              isCoolingDown("toggleSleep")
            }
          >
            <span>
              {requestedSleep ? "Sleep" : "Normal Mode"}
              {isCoolingDown("toggleSleep")
                ? ` (${getCooldownSeconds("toggleSleep")}s)`
                : ""}
            </span>

            <span
              className={`dropora-state-pill ${
                requestedSleep ? "active" : "inactive"
              }`}
            >
              {requestedSleep ? "On" : "Off"}
            </span>
          </button>

          <button
            type="button"
            className="dropora-send-button"
            onClick={handleRemoteRequest}
            disabled={
              !deviceUuid ||
              isControlling ||
              isChangingMode ||
              isCoolingDown("sendRemote") ||
              (typeof solenoidLocked !== "boolean" &&
                lockOverride === null &&
                remoteDraft.doorLocked === null)
            }
          >
            {isControlling ? (
              <>
                <LoaderCircle size={17} className="spin" />
                Sending Request...
              </>
            ) : isCoolingDown("sendRemote") ? (
              `Wait ${getCooldownSeconds("sendRemote")}s...`
            ) : (
              "Send Remote Request"
            )}
          </button>

          {!deviceUuid && !lockersLoading && (
            <p className="dropora-inline-message">
              No paired locker. Pair your device to use remote control.
            </p>
          )}
        </section>

        {/* MAINTENANCE CONTROL */}

        <section className="dropora-panel">
          <h2>Maintenance Control</h2>

          <div className="dropora-maintenance-actions">
            <button
              type="button"
              className="dropora-maintenance-start"
              onClick={handleMaintenanceStart}
              disabled={
                !deviceUuid ||
                isChangingMode ||
                isControlling ||
                deviceMode === "MAINTENANCE" ||
                isCoolingDown("maintenanceStart")
              }
            >
              {isChangingMode && deviceMode !== "MAINTENANCE" ? (
                <LoaderCircle size={17} className="spin" />
              ) : isCoolingDown("maintenanceStart") ? (
                `Start (${getCooldownSeconds("maintenanceStart")}s)`
              ) : (
                "Start"
              )}
            </button>

            <button
              type="button"
              className="dropora-maintenance-stop"
              onClick={handleMaintenanceStop}
              disabled={
                !deviceUuid ||
                isChangingMode ||
                isControlling ||
                deviceMode !== "MAINTENANCE" ||
                isCoolingDown("maintenanceStop")
              }
            >
              {isChangingMode && deviceMode === "MAINTENANCE" ? (
                <LoaderCircle size={17} className="spin" />
              ) : isCoolingDown("maintenanceStop") ? (
                `Stop (${getCooldownSeconds("maintenanceStop")}s)`
              ) : (
                "Stop"
              )}
            </button>
          </div>

          {deviceMode === "MAINTENANCE" && (
            <p className="dropora-inline-message">
              Maintenance mode is active.
            </p>
          )}
        </section>

        {/* FEEDBACK / ERRORS */}

        {(controlMessage ||
          controlError ||
          lockersError ||
          telemetryError ||
          mqttStatusError) && (
          <section className="dropora-feedback">
            {controlMessage && (
              <p className="dropora-feedback-success">
                {controlMessage}
              </p>
            )}

            {[
              controlError,
              lockersError,
              telemetryError,
              mqttStatusError,
            ]
              .filter(Boolean)
              .map((message, index) => (
                <p
                  className="dropora-feedback-error"
                  key={index}
                >
                  {message}
                </p>
              ))}
          </section>
        )}

        {/* DEVICE DETAILS */}

        <section className="dropora-panel dropora-extra-panel">
          <div className="dropora-section-heading">
            <div>
              <h2>Device Details</h2>
              <p>
                Latest information reported by your locker.
              </p>
            </div>

            <button
              type="button"
              className="dropora-small-button"
              onClick={fetchTelemetry}
              disabled={!deviceUuid || telemetryLoading}
            >
              {telemetryLoading ? (
                <LoaderCircle size={15} className="spin" />
              ) : (
                <RefreshCw size={15} />
              )}
              Refresh
            </button>
          </div>

          <div className="dropora-details-grid">
            <div>
              <span>Door Status</span>

              <strong>
                {doorClosed === true
                  ? "Closed"
                  : doorClosed === false
                  ? "Open"
                  : "Unknown"}
              </strong>
            </div>

            <div>
              <span>Object Weight</span>

              <strong>
                {weight !== undefined && weight !== null
                  ? `${weight} g`
                  : "—"}
              </strong>
            </div>

            <div>
              <span>Box Fill Level</span>

              <strong>
                {fillPercent !== undefined && fillPercent !== null
                  ? `${fillPercent}%`
                  : "—"}
              </strong>
            </div>

            <div>
              <span>Device Mode</span>

              <strong>
                {deviceMode === "MAINTENANCE"
                  ? "Maintenance"
                  : deviceMode === "SLEEP"
                  ? "Sleep"
                  : "Normal"}
              </strong>
            </div>
          </div>

          <button
            type="button"
            className="dropora-secondary-button"
            disabled={isCoolingDown("pairAnother")}
            onClick={() => {
              triggerCooldown("pairAnother");
              navigate("/pair-locker");
            }}
          >
            {isCoolingDown("pairAnother")
              ? `Pair Another Locker (${getCooldownSeconds("pairAnother")}s)`
              : "Pair Another Locker"}
          </button>

          <button
            type="button"
            className="dropora-secondary-button"
            onClick={handleRequestStatus}
            disabled={
              !deviceUuid ||
              mqttStatusLoading ||
              isCoolingDown("requestStatus")
            }
          >
            {mqttStatusLoading
              ? "Requesting..."
              : isCoolingDown("requestStatus")
              ? `Request Device Status (${getCooldownSeconds("requestStatus")}s)`
              : "Request Device Status"}
          </button>
        </section>

        {/* DOOR EVENT HISTORY */}

        <section className="dropora-panel dropora-extra-panel">
          <div className="dropora-section-heading">
            <div>
              <h2>Door Event History</h2>
              <p>Records when your locker door was opened and closed.</p>
            </div>

            <button
              type="button"
              className="dropora-small-button"
              onClick={() => fetchDoorEvents(0, false)}
              disabled={!deviceUuid || doorLoading}
            >
              {doorLoading ? (
                <LoaderCircle size={15} className="spin" />
              ) : (
                <RefreshCw size={15} />
              )}
              Refresh
            </button>
          </div>

          {!deviceUuid ? (
            <p className="dropora-history-message">
              Pair a locker to view its door event history.
            </p>
          ) : doorError ? (
            <div className="dropora-history-message">
              <p>{doorError}</p>

              <button
                type="button"
                className="dropora-small-button"
                onClick={() => {
                  triggerCooldown("doorTryAgain");
                  fetchDoorEvents(0, false);
                }}
                disabled={doorLoading || isCoolingDown("doorTryAgain")}
              >
                {isCoolingDown("doorTryAgain")
                  ? `Try Again (${getCooldownSeconds("doorTryAgain")}s)`
                  : "Try Again"}
              </button>
            </div>
          ) : doorLoading && doorEvents.length === 0 ? (
            <p className="dropora-history-message">
              Loading door event history...
            </p>
          ) : doorEvents.length === 0 ? (
            <p className="dropora-history-message">
              No door events recorded yet.
            </p>
          ) : (
            <div className="dropora-table-wrap">
              <table className="dropora-table">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Date and Time</th>
                    <th>Method</th>
                  </tr>
                </thead>

                <tbody>
                  {doorEvents.map((event) => {
                    const isOpened =
                      String(event.event_type || "").toLowerCase() === "opened";

                    return (
                      <tr key={event.id}>
                        <td data-label="Event">
                          <span
                            className={`dropora-parcel-status ${
                              isOpened ? "ready" : "collected"
                            }`}
                          >
                            {isOpened ? (
                              <DoorOpen size={14} />
                            ) : (
                              <DoorClosed size={14} />
                            )}

                            {isOpened ? "Opened" : "Closed"}
                          </span>
                        </td>

                        <td data-label="Date and Time">
                          {formatSleepDate(event.occurred_at)}
                        </td>

                        <td data-label="Method">
                          {event.method
                            ? event.method.charAt(0).toUpperCase() +
                              event.method.slice(1)
                            : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {doorPagination.has_more && (
            <button
              type="button"
              className="dropora-secondary-button"
              onClick={() => {
                triggerCooldown("doorLoadMore");
                fetchDoorEvents(
                  doorPagination.next_offset ??
                    doorPagination.offset + doorPagination.limit,
                  true
                );
              }}
              disabled={doorLoading || isCoolingDown("doorLoadMore")}
            >
              {doorLoading
                ? "Loading..."
                : isCoolingDown("doorLoadMore")
                ? `Load More (${getCooldownSeconds("doorLoadMore")}s)`
                : "Load More"}
            </button>
          )}
        </section>

        {/* PARCEL HISTORY */}

        <section className="dropora-panel dropora-extra-panel">
          <div className="dropora-section-heading">
            <div>
              <h2>Received Parcels</h2>
              <p>Your latest delivery records.</p>
            </div>

            <button
              type="button"
              className="dropora-small-button"
              disabled={isCoolingDown("viewAllParcels")}
              onClick={() => {
                triggerCooldown("viewAllParcels");
                navigate("/delivery-history");
              }}
            >
              {isCoolingDown("viewAllParcels")
                ? `View All (${getCooldownSeconds("viewAllParcels")}s)`
                : "View All"}
              <ChevronRight size={16} />
            </button>
          </div>

          {historyLoading ? (
            <p className="dropora-history-message">
              Loading parcel history...
            </p>
          ) : historyError ? (
            <div className="dropora-history-message">
              <p>{historyError}</p>

              <button
                type="button"
                className="dropora-small-button"
                disabled={isCoolingDown("parcelTryAgain")}
                onClick={() => {
                  triggerCooldown("parcelTryAgain");
                  fetchParcelHistory();
                }}
              >
                {isCoolingDown("parcelTryAgain")
                  ? `Try Again (${getCooldownSeconds("parcelTryAgain")}s)`
                  : "Try Again"}
              </button>
            </div>
          ) : parcelHistory.length === 0 ? (
            <p className="dropora-history-message">
              No delivery records available.
            </p>
          ) : (
            <div className="dropora-parcel-list">
              {parcelHistory.map((parcel) => {
                const status = String(
                  parcel.status || "to_receive"
                ).toLowerCase();

                const statusInfo = getParcelStatus(parcel);

                return (
                  <div
                    className="dropora-parcel-item"
                    key={parcel.id}
                  >
                    <div className="dropora-parcel-icon">
                      <Package size={19} />
                    </div>

                    <div className="dropora-parcel-info">
                      <strong>
                        {parcel.courier_type || "Unknown Courier"}
                      </strong>

                      <span>
                        {parcel.parcel_id || "Unavailable"}
                        {" · "}
                        {formatParcelDate(parcel.created_at)}
                      </span>
                    </div>

                    <span
                      className={`dropora-parcel-status ${statusInfo.type}`}
                    >
                      {status === "received" ? (
                        <CheckCircle2 size={14} />
                      ) : status === "cancelled" ? (
                        <XCircle size={14} />
                      ) : (
                        <Clock3 size={14} />
                      )}

                      {statusInfo.label}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* SLEEP HISTORY */}

        <section className="dropora-panel dropora-extra-panel">
          <div className="dropora-section-heading">
            <div>
              <h2>Sleep History</h2>
              <p>
                Records when your locker entered and exited sleep mode.
              </p>
            </div>

            <button
              type="button"
              className="dropora-small-button"
              onClick={() => fetchSleepEvents(0, false)}
              disabled={sleepLoading || !deviceUuid}
            >
              {sleepLoading ? (
                <LoaderCircle size={15} className="spin" />
              ) : (
                <RefreshCw size={15} />
              )}
              Refresh
            </button>
          </div>

          {!deviceUuid ? (
            <p className="dropora-history-message">
              Pair a locker to view its sleep history.
            </p>
          ) : sleepError ? (
            <div className="dropora-history-message">
              <p>{sleepError}</p>

              <button
                type="button"
                className="dropora-small-button"
                onClick={() => {
                  triggerCooldown("sleepTryAgain");
                  fetchSleepEvents(0, false);
                }}
                disabled={sleepLoading || isCoolingDown("sleepTryAgain")}
              >
                {isCoolingDown("sleepTryAgain")
                  ? `Try Again (${getCooldownSeconds("sleepTryAgain")}s)`
                  : "Try Again"}
              </button>
            </div>
          ) : sleepLoading && sleepEvents.length === 0 ? (
            <p className="dropora-history-message">
              Loading sleep history...
            </p>
          ) : sleepEvents.length === 0 ? (
            <p className="dropora-history-message">
              No sleep events recorded yet.
            </p>
          ) : (
            <div className="dropora-table-wrap">
              <table className="dropora-table">
                <thead>
                  <tr>
                    <th>Sleep Time</th>
                    <th>Wake Time</th>
                    <th>Duration</th>
                    <th>Status</th>
                  </tr>
                </thead>

                <tbody>
                  {sleepEvents.map((event) => (
                    <tr key={event.id}>
                      <td data-label="Sleep Time">
                        {formatSleepDate(event.slept_at)}
                      </td>

                      <td data-label="Wake Time">
                        {formatSleepDate(event.woke_at)}
                      </td>

                      <td data-label="Duration">
                        {formatSleepDuration(event.duration_seconds)}
                      </td>

                      <td data-label="Status">
                        <span
                          className={`dropora-parcel-status ${
                            event.woke_at ? "collected" : "ready"
                          }`}
                        >
                          {event.woke_at ? "Awake" : "Sleeping"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {sleepPagination.has_more && (
            <button
              type="button"
              className="dropora-secondary-button"
              onClick={() => {
                triggerCooldown("sleepLoadMore");
                fetchSleepEvents(
                  sleepPagination.next_offset ??
                    sleepPagination.offset +
                      sleepPagination.limit,
                  true
                );
              }}
              disabled={sleepLoading || isCoolingDown("sleepLoadMore")}
            >
              {sleepLoading
                ? "Loading..."
                : isCoolingDown("sleepLoadMore")
                ? `Load More (${getCooldownSeconds("sleepLoadMore")}s)`
                : "Load More"}
            </button>
          )}
        </section>
      </div>
    </div>
  );
}

export default Dashboard;
