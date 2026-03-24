// app.js - Ethio-Stellarium Frontend (No Zodiac)

console.log('🔵 app.js loaded - timestamp:', new Date().toISOString());

// ==================== CONFIGURATION ====================
const CONFIG = {
    API_BASE: window.location.origin,   // automatically uses correct host/port
    REFRESH_INTERVAL: 60000,            // 60 seconds
    MIN_ALTITUDE: -6,
    COLORS: {
        SUN: '#ffff00',
        MOON: '#c0c0c0',
        MERCURY: '#a5a5a5',
        VENUS: '#ffe4e1',
        MARS: '#ff6b6b',
        JUPITER: '#ffb347',
        SATURN: '#e6b800',
        URANUS: '#7ec8e0',
        NEPTUNE: '#4b9cd3',
        STAR: '#ffffff',
        HIGHLIGHT: '#ff4444',
        HORIZON: '#333333'
    },
    DIRECTIONS: [
        { label: 'N', amharic: 'ሰሜን', angle: 0 },
        { label: 'E', amharic: 'ምሥራቅ', angle: 90 },
        { label: 'S', amharic: 'ደቡብ', angle: 180 },
        { label: 'W', amharic: 'ምዕራብ', angle: 270 }
    ]
};

// ==================== HELPER FUNCTIONS ====================
function azAltToXY(az, alt, width, height) {
    const cx = width / 2;
    const cy = height / 2;
    const radius = Math.min(width, height) / 2 - 50;
    const theta = (az * Math.PI) / 180;
    const r = radius * (1 - Math.max(0, Math.min(90, alt)) / 90);
    return {
        x: Math.round(cx + r * Math.sin(theta)),
        y: Math.round(cy - r * Math.cos(theta))
    };
}

function gregorianToEthiopian(date) {
    const months = [
        "Meskerem", "Tekemt", "Hedar", "Tahsas", "Ter", "Yekatit",
        "Megabit", "Miazia", "Genbot", "Sene", "Hamle", "Nehasse", "Pagume"
    ];
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const day = date.getDate();

    let ethYear = year - 7;
    let ethMonth = month + 4;
    let ethDay = day;

    if (month >= 9 && day >= 11) {
        ethYear = year - 7;
        ethMonth = month - 8;
    } else {
        ethYear = year - 8;
        ethMonth = month + 4;
    }

    if (ethMonth > 12) {
        ethMonth -= 12;
        ethYear += 1;
    }
    if (ethMonth < 1) {
        ethMonth += 12;
        ethYear -= 1;
    }

    return {
        year: ethYear,
        monthName: months[ethMonth - 1] || "Pagume",
        day: ethDay
    };
}

// ==================== STATE MANAGEMENT ====================
const AppState = {
    currentDateTime: new Date(),
    celestialObjects: [],
    showZodiac: false,          // kept for compatibility, but never used
    highlightedStar: null,
    isLoading: false,
    error: null,

    setLoading(loading) {
        this.isLoading = loading;
        this.updateUI();
    },

    setError(err) {
        this.error = err;
        this.updateUI();
    },

    updateObjects(objects) {
        this.celestialObjects = objects || [];
        this.updateUI();
    },

    updateUI() {
        const stars = this.celestialObjects.filter(o => o.type === 'star').length;
        const planets = this.celestialObjects.filter(o => ['sun','moon','planet'].includes(o.type)).length;

        safeSetText('object-count', this.celestialObjects.length);
        safeSetText('star-count', stars);
        safeSetText('planet-count', planets);

        const warningEl = document.getElementById('warning-message');
        if (warningEl) warningEl.textContent = this.error || '';

        const highlightEl = document.getElementById('highlighted-star');
        if (highlightEl) highlightEl.textContent = this.highlightedStar ? `✨ Highlighted: ${this.highlightedStar}` : '';

        drawCanvas();
    }
};

function safeSetText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
}

// ==================== API COMMUNICATION ====================
async function fetchCelestialData() {
    AppState.setLoading(true);
    AppState.setError(null);

    try {
        const params = new URLSearchParams({
            include_stars: 'true',
            min_altitude: CONFIG.MIN_ALTITUDE.toString()
        });
        params.append('datetime', AppState.currentDateTime.toISOString());

        const response = await fetch(`${CONFIG.API_BASE}/positions?${params}`);
        if (!response.ok) {
            if (response.status === 503) {
                throw new Error("Astronomy data not loaded. Please restart the server.");
            } else if (response.status === 400) {
                throw new Error("Invalid date format.");
            } else {
                throw new Error(`Server error: ${response.status}`);
            }
        }

        const data = await response.json();

        // Add screen coordinates
        const objects = (data.objects || []).map(obj => {
            const { x, y } = azAltToXY(obj.az, obj.alt, 600, 600);
            return { ...obj, screenX: x, screenY: y };
        });

        AppState.updateObjects(objects);
        console.log(`Loaded ${objects.length} objects (${objects.filter(o => o.type === 'star').length} stars)`);
    } catch (err) {
        if (err.name === 'TypeError' && err.message.includes('fetch')) {
            AppState.setError("Network error: Cannot connect to server. Is it running on port 8001?");
        } else if (err.name === 'SyntaxError') {
            AppState.setError("Server returned invalid data.");
        } else {
            AppState.setError(err.message || "Failed to load sky data.");
        }
        console.error('Fetch error:', err);
    } finally {
        AppState.setLoading(false);
    }
}

// ==================== CANVAS DRAWING ====================
const canvas = document.getElementById('sky-canvas');
const ctx = canvas.getContext('2d');

function drawCanvas() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const w = canvas.width;
    const h = canvas.height;

    // Dark gradient background
    const grad = ctx.createRadialGradient(w/2, h/2, 0, w/2, h/2, w/2);
    grad.addColorStop(0, '#0a0a20');
    grad.addColorStop(1, '#000000');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Horizon circle
    const radius = Math.min(w, h) / 2 - 50;
    ctx.strokeStyle = CONFIG.COLORS.HORIZON;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(w/2, h/2, radius, 0, Math.PI * 2);
    ctx.stroke();

    // Altitude rings (30°, 60°)
    ctx.strokeStyle = '#222';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
        ctx.beginPath();
        ctx.arc(w/2, h/2, radius * (i / 3), 0, Math.PI * 2);
        ctx.stroke();
    }

    // Directions (English + Amharic)
    drawDirections();

    // Celestial objects
    drawCelestialObjects();

    if (AppState.isLoading) drawLoadingIndicator();
}

function drawDirections() {
    const w = canvas.width;
    const h = canvas.height;
    const radius = Math.min(w, h) / 2 - 50;

    CONFIG.DIRECTIONS.forEach(dir => {
        const rad = (dir.angle * Math.PI) / 180;
        const x = w/2 + radius * Math.sin(rad);
        const y = h/2 - radius * Math.cos(rad);

        // English
        ctx.fillStyle = 'white';
        ctx.font = 'bold 14px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(dir.label, x, y - 5);

        // Amharic
        ctx.font = 'bold 14px "Noto Sans Ethiopic", sans-serif';
        ctx.textBaseline = 'top';
        ctx.fillText(dir.amharic, x, y + 5);
    });
}

function drawCelestialObjects() {
    if (!AppState.celestialObjects.length) return;

    const w = canvas.width;
    const h = canvas.height;

    AppState.celestialObjects.forEach(obj => {
        if (obj.alt < CONFIG.MIN_ALTITUDE) return;
        if (!obj.screenX) return;

        const isHighlighted = obj.name === AppState.highlightedStar;

        let color = CONFIG.COLORS.STAR;
        let size = 4;

        switch (obj.type) {
            case 'sun': color = CONFIG.COLORS.SUN; size = 10; break;
            case 'moon': color = CONFIG.COLORS.MOON; size = 8; break;
            case 'planet': color = getPlanetColor(obj.name); size = 6; break;
            case 'star': size = Math.max(1.5, 6 - (obj.magnitude || 2) * 0.5); break;
        }

        if (isHighlighted) {
            drawHighlight(obj.screenX, obj.screenY, size + 4);
            color = CONFIG.COLORS.HIGHLIGHT;
            size += 2;
            // Label
            ctx.fillStyle = 'white';
            ctx.font = 'bold 12px sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(obj.name, obj.screenX + 15, obj.screenY - 10);
        }

        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(obj.screenX, obj.screenY, size, 0, Math.PI * 2);
        ctx.fill();

        // Glow for bright objects
        if (obj.type === 'sun' || (obj.magnitude && obj.magnitude < 1)) {
            ctx.shadowColor = color;
            ctx.shadowBlur = 10;
            ctx.fill();
            ctx.shadowBlur = 0;
        }

        // Label for planets and bright stars (if not already labelled as highlight)
        if (!isHighlighted && (obj.type !== 'star' || (obj.magnitude && obj.magnitude < 2))) {
            ctx.fillStyle = 'rgba(255,255,255,0.7)';
            ctx.font = '10px sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(obj.name, obj.screenX + 8, obj.screenY - 5);
        }
    });
}

function getPlanetColor(name) {
    const upper = name.toUpperCase();
    return CONFIG.COLORS[upper] || CONFIG.COLORS.STAR;
}

function drawHighlight(x, y, size) {
    ctx.strokeStyle = CONFIG.COLORS.HIGHLIGHT;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, size + 2, 0, Math.PI * 2);
    ctx.stroke();
}

function drawLoadingIndicator() {
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'white';
    ctx.font = '16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Loading sky data...', canvas.width / 2, canvas.height / 2);
}

// ==================== DATE & TIME SLIDER ====================
function updateDateDisplay() {
    const now = AppState.currentDateTime;
    const gregorian = now.toLocaleString('en-US', {
        weekday: 'short', year: 'numeric', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    safeSetText('gregorian-date', gregorian);

    const eth = gregorianToEthiopian(now);
    safeSetText('ethiopian-date', `${eth.day} ${eth.monthName} ${eth.year} ዓ.ም.`);
}

function handleSliderChange(value) {
    const start = new Date('1900-01-01T00:00:00Z');
    const end = new Date('2050-12-31T23:59:59Z');
    const range = end - start;
    const newDate = new Date(start.getTime() + (range * value / 100));

    // Preserve current time of day
    const old = AppState.currentDateTime;
    newDate.setHours(old.getHours());
    newDate.setMinutes(old.getMinutes());
    newDate.setSeconds(old.getSeconds());

    AppState.currentDateTime = newDate;
    updateDateDisplay();
    fetchCelestialData();
}

// ==================== EVENT LISTENERS ====================
function setupEventListeners() {
    // Time slider
    const slider = document.getElementById('time-slider');
    if (slider) {
        slider.addEventListener('input', (e) => handleSliderChange(parseFloat(e.target.value)));
        slider.value = 50;  // default to roughly 1975
    }

    // Refresh
    document.getElementById('refresh-data')?.addEventListener('click', fetchCelestialData);

    // Clear highlight
    document.getElementById('clear-highlight')?.addEventListener('click', () => {
        AppState.highlightedStar = null;
        AppState.updateUI();
    });

    // "Now" button – create it if missing (HTML may have it)
    let nowBtn = document.getElementById('now-button');
    if (!nowBtn) {
        nowBtn = document.createElement('button');
        nowBtn.id = 'now-button';
        nowBtn.textContent = '⏰ Now';
        const controls = document.getElementById('controls');
        if (controls) controls.appendChild(nowBtn);
    }
    nowBtn.addEventListener('click', () => {
        AppState.currentDateTime = new Date();
        // Update slider position to match current date
        const start = new Date('1900-01-01T00:00:00Z');
        const end = new Date('2050-12-31T23:59:59Z');
        const range = end - start;
        const pos = (AppState.currentDateTime - start) / range * 100;
        if (slider) slider.value = Math.min(100, Math.max(0, pos));
        updateDateDisplay();
        fetchCelestialData();
    });

    // Click-to-highlight on canvas
    canvas.addEventListener('click', (e) => {
        const rect = canvas.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const clickY = e.clientY - rect.top;

        let closest = null;
        let minDist = Infinity;

        AppState.celestialObjects.forEach(obj => {
            if (!obj.screenX) return;
            const d = Math.hypot(obj.screenX - clickX, obj.screenY - clickY);
            if (d < minDist && d < 35) {
                minDist = d;
                closest = obj;
            }
        });

        if (closest) {
            AppState.highlightedStar = closest.name;
            AppState.updateUI();
        }
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
        // 1-5 for bright stars
        if (e.key >= '1' && e.key <= '5') {
            const stars = ['Sirius', 'Canopus', 'Arcturus', 'Vega', 'Capella'];
            const idx = parseInt(e.key) - 1;
            if (idx < stars.length) {
                AppState.highlightedStar = stars[idx];
                AppState.updateUI();
            }
        }
        // ESC to clear highlight
        if (e.key === 'Escape') {
            AppState.highlightedStar = null;
            AppState.updateUI();
        }
    });
}

// ==================== INITIALIZATION ====================
async function init() {
    console.log('Ethio-Stellarium initializing...');
    const debugEl = document.getElementById('debug-indicator');
    if (debugEl) {
        debugEl.innerHTML = '✅ JS Loaded';
        debugEl.style.background = 'green';
    }

    setupEventListeners();
    updateDateDisplay();
    await fetchCelestialData();

    setInterval(fetchCelestialData, CONFIG.REFRESH_INTERVAL);

    function animationLoop() {
        drawCanvas();
        requestAnimationFrame(animationLoop);
    }
    animationLoop();
    console.log('Initialization complete');
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}