"""
SQLite setup + helpers for GreenPath Bengaluru.

Phase 2 introduces the `aqi_readings` table, used to persist every
station reading we pull from WAQI so later phases (3, 6, 7) can do
interpolation, hour-bucketed fallback, and trend detection off of
real stored history instead of re-hitting the API every time.
"""
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

# Keep the database at the legacy backend path. Express writes new readings
# there, and this graph service reads those same rows when building its cache.
DB_PATH = Path(os.getenv("GREENPATH_DB_PATH", str(Path(__file__).resolve().parent.parent / "backend" / "greenpath.db")))

SCHEMA = """
CREATE TABLE IF NOT EXISTS aqi_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    station_name TEXT NOT NULL,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    aqi INTEGER,              -- NULL if the station returned no valid reading
    dominant_pollutant TEXT,
    fetched_at TEXT NOT NULL, -- ISO 8601 UTC timestamp of when we fetched it
    station_time TEXT,        -- ISO 8601 timestamp WAQI reports for the reading itself
    source TEXT NOT NULL DEFAULT 'live'  -- 'live' now; Phase 6 adds 'historical_fallback'
);
"""

INDEX = """
CREATE INDEX IF NOT EXISTS idx_aqi_station_time
ON aqi_readings (station_name, fetched_at);
"""


@contextmanager
def get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db():
    with get_conn() as conn:
        conn.execute(SCHEMA)
        conn.execute(INDEX)


def insert_reading(conn, station_name, lat, lon, aqi, dominant_pollutant,
                    fetched_at, station_time, source="live"):
    conn.execute(
        """
        INSERT INTO aqi_readings
            (station_name, lat, lon, aqi, dominant_pollutant, fetched_at, station_time, source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (station_name, lat, lon, aqi, dominant_pollutant, fetched_at, station_time, source),
    )


def latest_reading_for_station(conn, station_name):
    row = conn.execute(
        """
        SELECT * FROM aqi_readings
        WHERE station_name = ?
        ORDER BY fetched_at DESC
        LIMIT 1
        """,
        (station_name,),
    ).fetchone()
    return dict(row) if row else None


def latest_reading_all_stations(conn):
    """One row per station: its most recent reading."""
    rows = conn.execute(
        """
        SELECT ar.*
        FROM aqi_readings ar
        INNER JOIN (
            SELECT station_name, MAX(fetched_at) AS max_fetched
            FROM aqi_readings
            GROUP BY station_name
        ) latest
        ON ar.station_name = latest.station_name AND ar.fetched_at = latest.max_fetched
        """
    ).fetchall()
    return [dict(r) for r in rows]
