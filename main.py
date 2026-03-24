from pathlib import Path
from fastapi import FastAPI, Query, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, ORJSONResponse
from skyfield.api import load, wgs84, Star
from skyfield.data import hipparcos
import datetime
import pandas as pd
import uvicorn
import traceback
import logging

# Set up logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Ethio-Stellarium API", default_response_class=ORJSONResponse)

# CORS for frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

BASE_DIR = Path(__file__).resolve().parent

# --- Static files (explicit routes) ---
@app.get("/")
async def serve_index():
    return FileResponse(BASE_DIR / "index.html")

@app.get("/app.js")
async def serve_app_js():
    return FileResponse(BASE_DIR / "app.js")

@app.get("/static/app.js")
async def serve_app_js_fallback():
    return FileResponse(BASE_DIR / "app.js")

# --- Star name mapping ---
STAR_NAMES = {
    27989: 'Sirius',
    30438: 'Canopus',
    69673: 'Arcturus',
    91262: 'Vega',
    24608: 'Capella',
    24436: 'Rigel',
    37279: 'Procyon',
    27913: 'Betelgeuse',
    7588: 'Achernar',
    97649: 'Altair',
    32349: 'Aldebaran',
    60718: 'Regulus',
    85927: 'Antares',
    60129: 'Deneb',
    36850: 'Pollux',
    37826: 'Castor',
    113368: 'Fomalhaut'
}

# --- Load astronomical data (once at startup) ---
try:
    eph = load('de421.bsp')
    ts = load.timescale()
    earth = eph['earth']
    addis = earth + wgs84.latlon(9.03, 38.74, elevation_m=2355)

    # Load Hipparcos catalog
    with load.open(hipparcos.URL) as f:
        stars_df = hipparcos.load_dataframe(f)

    # Clean data: remove stars with missing coordinates, keep bright ones
    stars_df = stars_df[
        stars_df['ra_degrees'].notnull() &
        stars_df['dec_degrees'].notnull() &
        (stars_df['magnitude'] <= 5.0)
    ]

    # Pre‑compute Star objects once (massive speedup)
    STAR_OBJECTS = [Star.from_dataframe(row) for _, row in stars_df.iterrows()]
    STAR_NAMES_LIST = [STAR_NAMES.get(idx, f"HIP {idx}") for idx in stars_df.index]
    STAR_MAGS_LIST = stars_df['magnitude'].tolist()

    logger.info(f"✅ Precomputed {len(STAR_OBJECTS)} stars.")
except Exception as e:
    logger.error(f"Setup Error: {e}")
    traceback.print_exc()
    eph = ts = addis = None
    stars_df = pd.DataFrame()
    STAR_OBJECTS = []
    STAR_NAMES_LIST = []
    STAR_MAGS_LIST = []

# --- Test endpoints ---
@app.get("/test")
def test_endpoint():
    return {
        "status": "ok",
        "message": "Server running on port 8001",
        "time": datetime.datetime.now().isoformat(),
        "ephemeris_loaded": eph is not None,
        "stars_loaded": len(STAR_OBJECTS)
    }

@app.get("/test-positions")
def test_positions():
    try:
        if eph is None:
            return {"status": "error", "error": "Ephemeris not loaded"}
        dt = datetime.datetime(2025, 3, 11, 12, 0, 0, tzinfo=datetime.timezone.utc)
        t = ts.from_datetime(dt)
        sun = eph['sun']
        astrometric = addis.at(t).observe(sun)
        alt, az, _ = astrometric.apparent().altaz()
        moon = eph['moon']
        astrometric_moon = addis.at(t).observe(moon)
        alt_moon, az_moon, _ = astrometric_moon.apparent().altaz()
        return {
            "status": "ok",
            "sun": {"alt": float(alt.degrees), "az": float(az.degrees)},
            "moon": {"alt": float(alt_moon.degrees), "az": float(az_moon.degrees)},
            "stars_loaded": len(STAR_OBJECTS),
            "datetime": dt.isoformat()
        }
    except Exception as e:
        traceback.print_exc()
        return {"status": "error", "error": str(e)}

@app.get("/test-star")
def test_star(hip_id: int = Query(27989, description="Hipparcos ID")):
    try:
        if eph is None or stars_df is None or stars_df.empty:
            return {"status": "error", "error": "Star data not loaded"}
        if hip_id not in stars_df.index:
            return {"status": "error", "error": f"Star HIP {hip_id} not found"}
        dt = datetime.datetime.now(datetime.timezone.utc)
        t = ts.from_datetime(dt)
        star_row = stars_df.loc[hip_id]
        star = Star.from_dataframe(star_row)
        astrometric = addis.at(t).observe(star)
        alt, az, _ = astrometric.apparent().altaz()
        return {
            "status": "ok",
            "star": {
                "name": STAR_NAMES.get(hip_id, f"HIP {hip_id}"),
                "hip_id": hip_id,
                "magnitude": float(star_row['magnitude']),
                "alt": float(alt.degrees),
                "az": float(az.degrees)
            },
            "time": dt.isoformat()
        }
    except Exception as e:
        traceback.print_exc()
        return {"status": "error", "error": str(e)}

# --- MAIN POSITIONS ENDPOINT (synchronous + precomputed star objects) ---
@app.get("/positions")
def get_positions(
    datetime_str: str = Query(None, alias="datetime"),
    include_stars: bool = Query(True),
    min_altitude: float = Query(-6.0)
):
    try:
        if eph is None or addis is None:
            raise HTTPException(status_code=503, detail="Ephemeris not loaded")

        # Parse datetime
        if datetime_str:
            try:
                dt = datetime.datetime.fromisoformat(datetime_str.replace('Z', '+00:00'))
            except ValueError:
                raise HTTPException(status_code=400, detail="Invalid datetime format. Use ISO format.")
        else:
            dt = datetime.datetime.now(datetime.timezone.utc)

        t = ts.from_datetime(dt)
        results = []

        # Planets + Sun + Moon (safe loop)
        planet_names = ['Sun', 'Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn']
        for name in planet_names:
            try:
                if name == 'Sun':
                    target = eph['sun']
                elif name == 'Moon':
                    target = eph['moon']
                elif name == 'Mercury':
                    target = eph['mercury']
                elif name == 'Venus':
                    target = eph['venus']
                elif name == 'Mars':
                    target = eph['mars']
                elif name == 'Jupiter':
                    target = eph['jupiter_barycenter']
                elif name == 'Saturn':
                    target = eph['saturn_barycenter']
                else:
                    continue

                astrometric = addis.at(t).observe(target)
                alt, az, _ = astrometric.apparent().altaz()
                if alt.degrees >= min_altitude:
                    obj_type = "sun" if name == "Sun" else "moon" if name == "Moon" else "planet"
                    results.append({
                        "name": name,
                        "az": float(az.degrees),
                        "alt": float(alt.degrees),
                        "type": obj_type
                    })
            except Exception as e:
                print(f"Planet error {name}: {e}")
                continue

        # Stars – loop over precomputed star objects
        if include_stars and STAR_OBJECTS:
            star_count = 0
            for i, star in enumerate(STAR_OBJECTS):
                try:
                    astrometric = addis.at(t).observe(star)
                    alt, az, _ = astrometric.apparent().altaz()
                    if alt.degrees >= min_altitude:
                        results.append({
                            "name": STAR_NAMES_LIST[i],
                            "az": float(az.degrees),
                            "alt": float(alt.degrees),
                            "type": "star",
                            "magnitude": float(STAR_MAGS_LIST[i])
                        })
                        star_count += 1
                except Exception as e:
                    logger.warning(f"Star error for {STAR_NAMES_LIST[i]}: {e}")
                    continue
            logger.info(f"Added {star_count} stars")

        return {"objects": results, "count": len(results)}

    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))

# --- Utility endpoints ---
@app.get("/health")
def health():
    return {
        "status": "online",
        "stars_loaded": len(STAR_OBJECTS),
        "ephemeris_loaded": eph is not None,
        "location_loaded": addis is not None,
        "port": 8001
    }

@app.get("/debug")
def debug_files():
    import os
    files = os.listdir(BASE_DIR)
    return {
        "directory": str(BASE_DIR),
        "files": files,
        "app_js_exists": "app.js" in files,
        "index_html_exists": "index.html" in files
    }

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8001, workers=4)