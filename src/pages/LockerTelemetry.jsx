
import { useEffect, useState, useCallback } from "react";

import {
  getPairedLockers,
  getLockerTelemetry,
} from "../services/telemetryService";

import {
  startMaintenance,
  stopMaintenance,
  requestDeviceStatus,
  getCurrentMaintenanceData
} from "../services/locker.jsx";

import {
  Activity,
  RefreshCw,
  Scale,
  Lock,
  Unlock,
  DoorOpen,
  DoorClosed,
  Package,
  Wifi,
  WifiOff,
  Clock,
  BatteryCharging,
  AlertCircle,
} from "lucide-react";

function LockerTelemetry() {
  const [lockers, setLockers] = useState([]);
  const [selectedLocker, setSelectedLocker] = useState("");

  const [telemetry, setTelemetry] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const [maintenanceData, setMaintenanceData] = useState(null);
  const [maintenanceLoading, setMaintenanceLoading] = useState(false);
  const [maintenanceError, setMaintenanceError] = useState("");
  const [deviceStatus, setDeviceStatus] = useState("UNKNOWN");
  // ======================================
  // GET PAIRED LOCKERS FOR LOGGED-IN USER
  // ======================================
  const loadLockers = useCallback(async () => {
    try {
      const data = await getPairedLockers();

      const devices = Array.isArray(data.devices)
        ? data.devices
        : [];

      setLockers(devices);

      setSelectedLocker((previous) => {
        if (
          previous &&
          devices.some(
            (locker) => locker.device_uuid === previous
          )
        ) {
          return previous;
        }

        return devices.length > 0
          ? devices[0].device_uuid
          : "";
      });

      if (devices.length === 0) {
        setTelemetry([]);
        setSelectedLocker("");
      }

      setError("");

      return devices;
    } catch (err) {
      console.error("Load lockers error:", err);

      setLockers([]);
      setSelectedLocker("");
      setTelemetry([]);

      setError(
        err.message || "Failed to load paired lockers."
      );

      return [];
    }
  }, []);

  // ======================================
  // GET TELEMETRY ONLY FOR USER'S PAIRED LOCKERS
  // ======================================
  const loadTelemetry = useCallback(
    async (deviceUuid, pairedDevices = lockers) => {
      if (!deviceUuid) {
        setTelemetry([]);
        return;
      }

      const isPairedLocker = pairedDevices.some(
        (locker) => locker.device_uuid === deviceUuid
      );

      if (!isPairedLocker) {
        setTelemetry([]);
        return;
      }

      try {
        const data = await getLockerTelemetry(
          deviceUuid,
          0,
          10
        );

        const records = Array.isArray(data.telemetry)
          ? data.telemetry
          : [];

        const filteredRecords = records.filter(
          (record) =>
            !record.device_uuid ||
            record.device_uuid === deviceUuid
        );

        setTelemetry(filteredRecords);
        setError("");
      } catch (err) {
        console.error("Load telemetry error:", err);

        setTelemetry([]);

        setError(
          err.message || "Failed to load telemetry."
        );
      }
    },
    [lockers]
  );

  // ======================================
  // INITIAL LOADING
  // ======================================
  useEffect(() => {
    const initialize = async () => {
      setLoading(true);

      await loadLockers();

      setLoading(false);
    };

    initialize();
  }, [loadLockers]);

  useEffect(() => {

    const sampleFunc = ()=>{

      setMaintenanceData(getCurrentMaintenanceData());

    }

    setInterval(sampleFunc, 1000)


  }, [])

  // ======================================
  // LOAD TELEMETRY WHEN SELECTED LOCKER CHANGES
  // ======================================
  useEffect(() => {
    if (!selectedLocker) {
      setTelemetry([]);
      return;
    }

    loadTelemetry(selectedLocker);
  }, [selectedLocker, loadTelemetry]);

  // ======================================
  // AUTO-REFRESH TELEMETRY EVERY 3 SECONDS
  // ======================================
  useEffect(() => {
    if (!selectedLocker) {
      setTelemetry([]);
      return;
    }

    const interval = setInterval(() => {
      loadTelemetry(selectedLocker);
    }, 3000);

    return () => clearInterval(interval);
  }, [selectedLocker, loadTelemetry]);

  // ======================================
  // MANUAL REFRESH
  // ======================================
  const handleRefresh = async () => {
    setRefreshing(true);
    setError("");
    setMaintenanceData(currentMaintenanceData)

    try {
      const devices = await loadLockers();

      const currentLocker = devices.find(
        (locker) => locker.device_uuid === selectedLocker
      );

      const targetUuid = currentLocker
        ? selectedLocker
        : devices[0]?.device_uuid;

      if (!targetUuid) {
        setTelemetry([]);
        setSelectedLocker("");
        return;
      }

      await loadTelemetry(targetUuid, devices);

      if (targetUuid !== selectedLocker) {
        setSelectedLocker(targetUuid);
      }
    } catch (err) {
      console.error("Refresh telemetry error:", err);

      setError(
        err.message || "Unable to refresh telemetry."
      );
    } finally {
      setRefreshing(false);
    }
  };

  // ======================================
  // MAINTENANCE MODE - MQTT
  // ======================================
  const handleStartMaintenance = async () => {
    if (!selectedLocker) {
      setMaintenanceError(
        "Please select a paired locker first."
      );
      return;
    }

    try {
      setMaintenanceLoading(true);
      setMaintenanceError("");

      const response = await startMaintenance();

      console.log("Start maintenance response:", response);
      setMaintenanceData(response);
      

      const status = await requestDeviceStatus();

      setDeviceStatus(
        String(status).trim().toUpperCase()
      );
    } catch (err) {
      console.error("Start maintenance error:", err);

      setMaintenanceError(
        err.message || "Unable to start maintenance mode."
      );
    } finally {
      setMaintenanceLoading(false);
    }
  };

  const handleStopMaintenance = async () => {
    if (!selectedLocker) {
      setMaintenanceError(
        "Please select a paired locker first."
      );
      return;
    }

    try {
      setMaintenanceLoading(true);
      setMaintenanceError("");

      const response = await stopMaintenance();
      setMaintenanceData(response);

      const status = await requestDeviceStatus();

      setDeviceStatus(
        String(status).trim().toUpperCase()
      );
    } catch (err) {
      console.error("Stop maintenance error:", err);

      setMaintenanceError(
        err.message || "Unable to stop maintenance mode."
      );
    } finally {
      setMaintenanceLoading(false);
    }
  };
  // ======================================
  // LATEST TELEMETRY
  // ======================================
  const latest =
    telemetry.length > 0 ? telemetry[0] : null;

  const payload = latest?.payload || {};

  // ======================================
  // SENSOR VALUES
  // ======================================
  const weight = payload.object_weight_g;
  const fillPercent = payload.box_fill_percent;
  const isLocked = payload.solenoid_locked;
  const isDoorClosed = payload.door_closed;
  const powerSaving = payload.power_saving;

 // ======================================
  // ULTRASONIC DISTANCE
  // ======================================
  const distance =
    payload.ultrasonic_distance_cm ??
    payload.distance_cm ??
    payload.proximity_distance_cm ??
    payload.proximity_cm ??
    payload.object_distance_cm ??
    payload.distance ??
    null;

  // ======================================
// FILL LEVEL COLOR
// ======================================
const getFillLevelStatus = (value) => {
  const percentage = Math.min(
    Math.max(Number(value) || 0, 0),
    100
  );

  if (percentage >= 75) {
    return {
      label: percentage >= 100 ? "Full" : "Nearly Full",
      className: "fill-critical",
    };
  }

  if (percentage >= 50) {
    return {
      label: "High",
      className: "fill-high",
    };
  }

  if (percentage >= 25) {
    return {
      label: "Moderate",
      className: "fill-medium",
    };
  }

  return {
    label: "Low",
    className: "fill-low",
  };
};

const fillStatus =
  fillPercent !== undefined && fillPercent !== null
    ? getFillLevelStatus(fillPercent)
    : {
        label: "No data",
        className: "fill-unknown",
      };
  // ======================================
  // FORMAT DATE
  // ======================================
  const formatDate = (date) => {
    if (!date) return "--";

    const parsedDate = new Date(date);

    if (Number.isNaN(parsedDate.getTime())) {
      return "--";
    }

    return parsedDate.toLocaleString("en-PH", {
      dateStyle: "medium",
      timeStyle: "medium",
    });
  };

  // ======================================
  // STATUS HELPER
  // ======================================
  const getStatus = (
    value,
    trueLabel,
    falseLabel
  ) => {
    if (value === undefined || value === null) {
      return {
        label: "No data",
        className: "status-unknown",
      };
    }

    return {
      label: value ? trueLabel : falseLabel,
      className: value
        ? "status-success"
        : "status-warning",
    };
  };

  const lockStatus = getStatus(
    isLocked,
    "Locked",
    "Unlocked"
  );

  const doorStatus = getStatus(
    isDoorClosed,
    "Closed",
    "Open"
  );

  const connectionStatus = latest
    ? "Online"
    : "Waiting for telemetry";

  // ======================================
  // LOADING SCREEN
  // ======================================
  if (loading) {
    return (
      <div className="telemetry-page">
        <div className="telemetry-loading">
          <RefreshCw
            className="spin"
            size={30}
          />

          <p>Loading locker telemetry...</p>
        </div>
      </div>
    );
  }

  // ======================================
  // MAIN PAGE
  // ======================================
  return (
    <div className="telemetry-page">

      {/* PAGE HEADER */}
      <div className="telemetry-header">
        <div>
          <h1>Locker Telemetry</h1>

          <p>
            Monitor sensor readings and locker hardware status.
          </p>
        </div>

        <button
          className="telemetry-refresh-btn"
          onClick={handleRefresh}
          disabled={refreshing}
        >
          <RefreshCw
            size={17}
            className={refreshing ? "spin" : ""}
          />

          {refreshing
            ? "Refreshing..."
            : "Refresh"}
        </button>
      </div>

      {/* LOCKER SELECTOR */}
      <div className="telemetry-toolbar">
        <div className="telemetry-device-selector">
          <label htmlFor="locker-select">
            Select Locker
          </label>

          <select
            id="locker-select"
            value={selectedLocker}
            onChange={(e) =>
              setSelectedLocker(e.target.value)
            }
            disabled={lockers.length === 0}
          >
            {lockers.map((locker) => (
              <option
                key={locker.device_uuid}
                value={locker.device_uuid}
              >
                {locker.device_uuid}
              </option>
            ))}
          </select>
        </div>

        <div className="telemetry-connection">
          {latest ? (
            <>
              <Wifi size={18} />

              <span className="connection-online">
                {connectionStatus}
              </span>
            </>
          ) : (
            <>
              <WifiOff size={18} />

              <span className="connection-offline">
                {connectionStatus}
              </span>
            </>
          )}
        </div>
      </div>
 {/* MAINTENANCE MODE */}
      <div className="telemetry-section">
        <div className="telemetry-section-header">
          <div>
            <h2>Maintenance Mode</h2>

            <p>
              Control maintenance operations and inspect raw sensor readings.
            </p>
          </div>

          <span
            className={`table-status ${
              deviceStatus === "MAINTENANCE"
                ? "table-locked"
                : deviceStatus === "NORMAL"
                ? "table-closed"
                : ""
            }`}
          >
            {deviceStatus}
          </span>
        </div>

        <div
          className="maintenance-controls"
          style={{
            display: "flex",
            gap: "12px",
            flexWrap: "wrap",
            margin: "16px 0",
          }}
        >
          <button
            type="button"
            className="telemetry-refresh-btn"
            onClick={handleStartMaintenance}
            disabled={!selectedLocker || maintenanceLoading}
          >
            {maintenanceLoading
              ? "Processing..."
              : "Start Maintenance"}
          </button>

          <button
            type="button"
            className="telemetry-refresh-btn"
            onClick={handleStopMaintenance}
            disabled={!selectedLocker || maintenanceLoading}
          >
            Stop Maintenance
          </button>
        </div>

        {maintenanceError && (
          <div className="telemetry-error">
            <AlertCircle size={18} />

            <span>{maintenanceError}</span>
          </div>
        )}

        {maintenanceData && (
          <div className="telemetry-overview-grid">
            <div className="telemetry-overview-card">
              <div className="overview-heading">
                <Activity size={20} />
                <span>Raw Ultrasonic</span>
              </div>

              <div className="fill-percentage">
                {maintenanceData.raw_ultrasonic_us ?? "--"}
              </div>
            </div>

            <div className="telemetry-overview-card">
              <div className="overview-heading">
                <Scale size={20} />
                <span>Raw Load Cell</span>
              </div>

              <div className="fill-percentage">
                {maintenanceData.raw_loadcell ?? "--"}
              </div>
            </div>

            <div className="telemetry-overview-card">
              <div className="overview-heading">
                <DoorClosed size={20} />
                <span>Reed Switch</span>
              </div>

              <div className="fill-percentage">
                {String(maintenanceData.reed_switch ?? "--")}
              </div>
            </div>

            <div className="telemetry-overview-card">
              <div className="overview-heading">
                <Activity size={20} />
                <span>Master Status</span>
              </div>

              <div className="fill-percentage">
                {String(maintenanceData.master_status ?? "--")}
              </div>
            </div>

            <div className="telemetry-overview-card">
              <div className="overview-heading">
                <Activity size={20} />
                <span>Slave Status</span>
              </div>

              <div className="fill-percentage">
                {String(maintenanceData.slave_status ?? "--")}
              </div>
            </div>
          </div>
        )}
      </div>
      
      {/* NO PAIRED LOCKERS */}
      {lockers.length === 0 && (
        <div className="telemetry-empty">
          <Package size={45} />

          <h3>No paired lockers</h3>

          <p>
            Pair your ESP32 locker device first
            to view telemetry data.
          </p>
        </div>
      )}

      {/* NO TELEMETRY */}
      {lockers.length > 0 &&
        telemetry.length === 0 &&
        !error && (
          <div className="telemetry-empty">
            <Activity size={45} />

            <h3>No telemetry data yet</h3>

            <p>
              Waiting for your ESP32 to send sensor readings.
            </p>
          </div>
        )}

      {/* SENSOR DASHBOARD */}
      {latest && (
        <>
          {/* SENSOR CARDS */}
          <div className="telemetry-grid">

            {/* WEIGHT */}
            <div className="telemetry-card">
              <div className="telemetry-card-header">
                <div className="telemetry-icon weight-icon">
                  <Scale size={23} />
                </div>

                <span className="telemetry-label">
                  Weight Sensor
                </span>
              </div>

              <div className="telemetry-value">
                {weight !== undefined &&
                weight !== null
                  ? `${Number(weight).toLocaleString()} g`
                  : "--"}
              </div>

              <div className="telemetry-description">
                Detected parcel weight
              </div>

              {weight !== undefined &&
                weight !== null && (
                  <div className="telemetry-secondary">
                    {(Number(weight) / 1000).toFixed(3)} kg
                  </div>
                )}
            </div>

            {/* SOLENOID LOCK */}
            <div className="telemetry-card">
              <div className="telemetry-card-header">
                <div className="telemetry-icon lock-icon">
                  {isLocked ? (
                    <Lock size={23} />
                  ) : (
                    <Unlock size={23} />
                  )}
                </div>

                <span className="telemetry-label">
                  Solenoid Lock
                </span>
              </div>

              <div className="telemetry-value">
                {lockStatus.label}
              </div>

              <div className="telemetry-description">
                Electronic lock status
              </div>

              <span
                className={`telemetry-status ${lockStatus.className}`}
              >
                {lockStatus.label}
              </span>
            </div>

            {/* REED SWITCH */}
            <div className="telemetry-card">
              <div className="telemetry-card-header">
                <div className="telemetry-icon door-icon">
                  {isDoorClosed ? (
                    <DoorClosed size={23} />
                  ) : (
                    <DoorOpen size={23} />
                  )}
                </div>

                <span className="telemetry-label">
                  Magnetic Reed Switch
                </span>
              </div>

              <div className="telemetry-value">
                {doorStatus.label}
              </div>

              <div className="telemetry-description">
                Locker door status
              </div>

              <span
                className={`telemetry-status ${doorStatus.className}`}
              >
                {doorStatus.label}
              </span>
            </div>
          </div>

          {/* ADDITIONAL INFORMATION */}
          <div className="telemetry-section">
            <h2>Locker Overview</h2>

            <div className="telemetry-overview-grid">

              {/* FILL LEVEL */}
<div className={`telemetry-overview-card ${fillStatus.className}`}>
  <div className="overview-heading">
    <Package size={20} />
    <span>Locker Fill Level</span>
  </div>

  <div className="fill-percentage">
    <strong>
      {fillPercent !== undefined && fillPercent !== null
        ? `${fillPercent}%`
        : "--"}
    </strong>

    <span className="fill-level-label">
      {fillStatus.label}
    </span>
  </div>

  <div className="fill-bar">
    <div
      className="fill-bar-inner"
      style={{
        width: `${
          fillPercent !== undefined && fillPercent !== null
            ? Math.min(Math.max(Number(fillPercent) || 0, 0), 100)
            : 0
        }%`,
      }}
    />
  </div>

  <p>Estimated locker occupancy</p>
</div>

              {/* POWER SAVING */}
              <div className="telemetry-overview-card">
                <div className="overview-heading">
                  <BatteryCharging size={20} />

                  <span>Power Mode</span>
                </div>

                <div className="fill-percentage">
                  {powerSaving === undefined ||
                  powerSaving === null
                    ? "Unknown"
                    : powerSaving
                    ? "Saving"
                    : "Normal"}
                </div>

                <p>ESP32 power-saving mode</p>
              </div>

              {/* LAST UPDATE */}
              <div className="telemetry-overview-card">
                <div className="overview-heading">
                  <Clock size={20} />

                  <span>Last Update</span>
                </div>

                <div className="last-update">
                  {formatDate(
                    latest.recorded_at ||
                    latest.received_at
                  )}
                </div>

                <p>Latest telemetry received</p>
              </div>
            </div>
          </div>

          {/* TELEMETRY HISTORY */}
          <div className="telemetry-section">
            <div className="telemetry-section-header">
              <h2>Telemetry History</h2>

              <span>
                Latest {telemetry.length} records
              </span>
            </div>

            <div className="telemetry-table-container">
              <table className="telemetry-table">
                <thead>
                  <tr>
                    <th>Date &amp; Time</th>
                    <th>Weight</th>
                    <th>Lock</th>
                    <th>Door</th>
                    <th>Distance</th>
                    <th>Fill Level</th>
                  </tr>
                </thead>

                <tbody>
                  {telemetry.map((record) => {
                    const p = record.payload || {};

                    const recordDistance =
                      p.ultrasonic_distance_cm ??
                      p.distance_cm ??
                      p.proximity_distance_cm ??
                      p.proximity_cm ??
                      p.object_distance_cm ??
                      p.distance ??
                      null;

                    return (
                      <tr key={record.id}>
                        <td>
                          {formatDate(
                            record.recorded_at ||
                            record.received_at
                          )}
                        </td>

                        <td>
                          {p.object_weight_g !== undefined &&
                          p.object_weight_g !== null
                            ? `${p.object_weight_g} g`
                            : "--"}
                        </td>

                        <td>
                          <span
                            className={`table-status ${
                              p.solenoid_locked === undefined ||
                              p.solenoid_locked === null
                                ? ""
                                : p.solenoid_locked
                                ? "table-locked"
                                : "table-unlocked"
                            }`}
                          >
                            {p.solenoid_locked === undefined ||
                            p.solenoid_locked === null
                              ? "Unknown"
                              : p.solenoid_locked
                              ? "Locked"
                              : "Unlocked"}
                          </span>
                        </td>

                        <td>
                          <span
                            className={`table-status ${
                              p.door_closed === undefined ||
                              p.door_closed === null
                                ? ""
                                : p.door_closed
                                ? "table-closed"
                                : "table-open"
                            }`}
                          >
                            {p.door_closed === undefined ||
                            p.door_closed === null
                              ? "Unknown"
                              : p.door_closed
                              ? "Closed"
                              : "Open"}
                          </span>
                        </td>

                        <td>
                          {recordDistance !== null
                            ? `${recordDistance} cm`
                            : "--"}
                        </td>

                        <td>
                          {p.box_fill_percent !== undefined &&
                          p.box_fill_percent !== null
                            ? `${p.box_fill_percent}%`
                            : "--"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default LockerTelemetry;
