import { createGame, createDailyGame, stationById, lineById, addStop, undoStop, dispatchTrain, toggleHold, extensionCost, trainPosition, startGame, pauseGame, stepGame, stats, carriageCost, upgradeCarriages, shelterCost, upgradeShelter, activeIncident, report, bestResult, exportPlan, restorePlan, routeDetails, serviceInterval, networkPressure, TRAIN_COST, MAX_WAIT } from './game.js';

const $ = id => document.getElementById(id);
const svgNS = 'http://www.w3.org/2000/svg';
let game = createGame(), activeLine = 'green', selectedStation = 'central', building = true, activeEnd = 'tail', hoveredStation = null;
let lastTime = 0, lastHud = 0, speed = 1;
const fleetNodes = new Map();
const stationNodes = new Map(), trainNodes = new Map();
const records = {};
try {
    const saved = JSON.parse(localStorage.getItem('last-line-bests') || '{}');
    for (const [key, entry] of Object.entries(saved || {})) {
        const normal = ['waterfront', 'rush', 'festival'].includes(key) && entry?.scenario === key;
        const daily = /^\d{4}-\d{2}-\d{2}$/.test(key) && ['waterfront', 'rush', 'festival'].includes(entry?.scenario);
        if ((normal || daily) && Number.isFinite(entry.score) && Number.isFinite(entry.efficiency)) records[key] = entry;
    }
} catch { /* The game also works without local storage. */ }
let recorded = false;
const recordKey = () => game.dailyKey || game.scenario;

function recordShift() {
    const result = report(game), key = recordKey();
    if (!recorded) {
        records[key] = bestResult(records[key], result);
        recorded = true;
        try { localStorage.setItem('last-line-bests', JSON.stringify(records)); } catch {}
    }
    return result;
}

let savedPlan = null;
try {
    const plan = JSON.parse(localStorage.getItem('last-line-plan') || 'null');
    if (restorePlan(plan, 1)) savedPlan = plan;
} catch {}
function saveBlueprint() {
    const plan = exportPlan(game);
    if (!plan) return;
    savedPlan = plan;
    try {
        localStorage.setItem('last-line-plan', JSON.stringify(plan));
        game.message = 'Network blueprint saved for future shifts.';
    } catch { game.message = 'Blueprint saved for this session only.'; }
    updateHud();
}
function loadBlueprint() {
    if (game.state !== 'planning' || game.dailyKey) return;
    const next = restorePlan(savedPlan);
    if (next) setGame(next);
    else { game.message = 'No valid saved network available.'; updateHud(); }
}

const network = $('network'), zoomLevels = [1, 1.35, 1.75, 2.2];
let zoomIndex = 0, mapView = { x: 0, y: 0, width: 960, height: 650 }, pan = null;
function updateMapView(cx = mapView.x + mapView.width / 2, cy = mapView.y + mapView.height / 2) {
    const zoom = zoomLevels[zoomIndex], width = 960 / zoom, height = 650 / zoom;
    mapView = { x: Math.max(0, Math.min(960 - width, cx - width / 2)), y: Math.max(0, Math.min(650 - height, cy - height / 2)), width, height };
    network.setAttribute('viewBox', [mapView.x, mapView.y, width, height].join(' '));
    network.classList.toggle('is-zoomed', zoomIndex > 0);
    $('zoom-reset').textContent = Math.round(zoom * 100) + '%';
    $('zoom-out').disabled = zoomIndex === 0; $('zoom-in').disabled = zoomIndex === zoomLevels.length - 1;
}
$('zoom-in').addEventListener('click', () => {
    if (zoomIndex >= zoomLevels.length - 1) return;
    const first = zoomIndex === 0, station = stationById(game, selectedStation); zoomIndex++;
    if (first) updateMapView(station.x, station.y); else updateMapView();
});
$('zoom-out').addEventListener('click', () => { if (zoomIndex > 0) { zoomIndex--; updateMapView(); } });
$('zoom-reset').addEventListener('click', () => { zoomIndex = 0; updateMapView(480, 325); });
network.setAttribute('tabindex', '0');
network.addEventListener('pointerdown', event => {
    if (!zoomIndex || event.button !== 0 || event.target.closest('.station')) return;
    const rect = network.getBoundingClientRect(), scale = Math.min(rect.width / mapView.width, rect.height / mapView.height);
    pan = { id: event.pointerId, x: event.clientX, y: event.clientY, cx: mapView.x + mapView.width / 2, cy: mapView.y + mapView.height / 2, scale };
    network.setPointerCapture(event.pointerId); network.classList.add('panning'); event.preventDefault();
});
network.addEventListener('pointermove', event => {
    if (pan?.id !== event.pointerId) return;
    updateMapView(pan.cx - (event.clientX - pan.x) / pan.scale, pan.cy - (event.clientY - pan.y) / pan.scale);
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) network.addEventListener(event, () => { pan = null; network.classList.remove('panning'); });
network.addEventListener('keydown', event => {
    if (event.target !== network || !zoomIndex || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const dx = event.key === 'ArrowLeft' ? -60 : event.key === 'ArrowRight' ? 60 : 0, dy = event.key === 'ArrowUp' ? -60 : event.key === 'ArrowDown' ? 60 : 0;
    updateMapView(mapView.x + mapView.width / 2 + dx, mapView.y + mapView.height / 2 + dy);
});
updateMapView();

function svg(tag, attributes = {}, text = '') {
    const element = document.createElementNS(svgNS, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
    if (text) element.textContent = text;
    return element;
}
function clock(seconds) {
    const whole = Math.ceil(Math.max(0, seconds));
    return String(Math.floor(whole / 60)).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
}
function renderBuildPreview() {
    $('route-preview')?.remove();
    const line = lineById(game, activeLine), terminalId = activeEnd === 'head' ? line.stops[0] : line.stops.at(-1);
    const terminal = stationById(game, terminalId), destination = stationById(game, hoveredStation);
    $('line-end').textContent = activeEnd === 'head' ? '← Extend from start' : 'Extend from end →';
    $('line-end').setAttribute('aria-pressed', String(activeEnd === 'head'));
    $('line-end').disabled = !building || game.state === 'finished';
    const label = $('build-cost');
    if (!building) { label.textContent = 'Inspection only'; return; }
    if (!terminal) { label.textContent = 'First station is free'; return; }
    const cost = destination ? extensionCost(game, activeLine, destination.id, activeEnd) : null;
    if (cost === null) { label.textContent = 'From ' + terminal.name; return; }
    label.textContent = cost + ' CR' + (cost > game.budget ? ' · too costly' : ' · extend');
    $('tracks').append(svg('line', { id: 'route-preview', x1: terminal.x, y1: terminal.y, x2: destination.x, y2: destination.y,
        stroke: cost > game.budget ? '#c64e48' : line.color, 'stroke-width': 5, 'stroke-dasharray': '6 6', opacity: .65, 'pointer-events': 'none' }));
}
function chooseStation(id) {
    selectedStation = id; hoveredStation = null;
    if (building && game.state !== 'finished') {
        const line = lineById(game, activeLine);
        if (line.stops.includes(id)) game.message = stationById(game, id).name + ' is already on this line.';
        else if (!addStop(game, activeLine, id, activeEnd) && line.stops.length >= 8) game.message = 'This line has reached its eight-station limit.';
        renderTopology();
    }
    renderBuildPreview(); updateHud();
}
function buildStations() {
    $('stations').replaceChildren(); stationNodes.clear();
    for (const station of game.stations) {
        const group = svg('g', { transform: 'translate(' + station.x + ' ' + station.y + ')', class: 'station', tabindex: 0, role: 'button' });
        const halo = svg('circle', { class: 'station-halo', r: 18 });
        const ring = svg('circle', { class: 'station-ring', r: 10 });
        const label = svg('text', { class: 'station-label', y: -18, 'text-anchor': 'middle' }, station.name);
        const countBg = svg('rect', { class: 'queue-bg', x: 11, y: 6, width: 24, height: 17, rx: 8 });
        const count = svg('text', { class: 'queue-count', x: 23, y: 18, 'text-anchor': 'middle' }, '0');
        group.append(halo, ring, label, countBg, count);
        for (const event of ['pointerenter', 'focus']) group.addEventListener(event, () => { hoveredStation = station.id; renderBuildPreview(); });
        for (const event of ['pointerleave', 'blur']) group.addEventListener(event, () => { if (hoveredStation === station.id) hoveredStation = null; renderBuildPreview(); });
        group.addEventListener('click', () => chooseStation(station.id));
        group.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); chooseStation(station.id); }
        });
        $('stations').append(group);
        stationNodes.set(station.id, { group, count });
    }
}
function renderTracks() {
    const tracks = $('tracks'); tracks.replaceChildren();
    for (const line of game.lines) {
        if (line.stops.length < 2) continue;
        const points = line.stops.map(id => {
            const station = stationById(game, id); return station.x + ',' + station.y;
        }).join(' ');
        const width = line.id === activeLine ? 8 : 6;
        tracks.append(svg('polyline', { points, fill: 'none', stroke: '#f4f3ed', 'stroke-width': width + 5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
        tracks.append(svg('polyline', { points, fill: 'none', stroke: line.color, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': line.trains.length ? 'none' : '9 7' }));
    }
}
function renderTrains() {
    const active = new Set();
    for (const line of game.lines) for (const train of line.trains) {
        active.add(train.id);
        if (!trainNodes.has(train.id)) {
            const element = svg('g', { class: 'train' });
            const body = svg('rect', { x: -16, y: -9, width: 32, height: 18, rx: 5, fill: line.color, stroke: '#f4f3ed', 'stroke-width': 2 });
            const label = svg('text', { x: 0, y: 4, 'text-anchor': 'middle', class: 'train-count' }, '0');
            element.append(body, label); $('trains').append(element); trainNodes.set(train.id, { element, label });
        }
        const { element, label } = trainNodes.get(train.id), position = trainPosition(game, line, train);
        element.setAttribute('transform', 'translate(' + position.x + ' ' + position.y + ')');
        label.textContent = String(train.riders.length);
    }
    for (const [id, node] of trainNodes) if (!active.has(id)) { node.element.remove(); trainNodes.delete(id); }
}
function renderLines() {
    const list = $('line-list'); list.replaceChildren();
    for (const line of game.lines) {
        const button = document.createElement('button'); button.className = 'line-button';
        button.setAttribute('aria-pressed', String(line.id === activeLine));
        const color = document.createElement('span'); color.className = 'line-swatch'; color.style.background = line.color;
        color.textContent = line.name.charAt(0);
        const name = document.createElement('span'); name.className = 'line-name'; name.textContent = line.name.slice(4);
        const detail = document.createElement('small'); detail.textContent = line.stops.length + ' stops · ' + line.trains.length + ' trains';
        button.append(color, name, detail);
        button.addEventListener('click', () => { activeLine = line.id; renderTopology(); updateHud(); });
        list.append(button);
    }
}
function renderFleet() {
    const list = $('fleet-list'), line = lineById(game, activeLine);
    list.replaceChildren(); fleetNodes.clear();
    if (!line.trains.length) { const empty = document.createElement('small'); empty.textContent = 'No trains dispatched.'; list.append(empty); return; }
    for (const train of line.trains) {
        const row = document.createElement('div'); row.className = 'fleet-row';
        const labels = document.createElement('div'), title = document.createElement('strong'), detail = document.createElement('small');
        const button = document.createElement('button'); button.className = 'secondary hold-button';
        button.addEventListener('click', () => { toggleHold(game, line.id, train.id); updateHud(); });
        labels.append(title, detail); row.append(labels, button); list.append(row);
        fleetNodes.set(train.id, { title, detail, button });
    }
}
function updateFleet() {
    const line = lineById(game, activeLine);
    for (const train of line.trains) {
        const node = fleetNodes.get(train.id); if (!node) continue;
        const next = train.at + train.dir;
        const nextStation = stationById(game, line.stops[next >= 0 && next < line.stops.length ? next : train.at - train.dir]);
        node.title.textContent = 'Train ' + String(train.id).padStart(2, '0') + ' · ' + train.riders.length + '/' + train.capacity + ' aboard';
        node.detail.textContent = train.hold > 0 ? (train.progress === 0 ? 'Holding at platform · ' + Math.ceil(train.hold) + 's' : 'Hold queued → ' + nextStation.name) : 'Next: ' + nextStation.name;
        node.button.textContent = train.hold > 0 ? 'Release' : 'Hold 5s';
        node.button.setAttribute('aria-label', (train.hold > 0 ? 'Release train ' : 'Hold train ') + train.id);
        node.button.disabled = game.state === 'planning' || game.state === 'finished';
    }
}
function renderTopology() { renderLines(); renderTracks(); renderTrains(); renderBuildPreview(); renderFleet(); }
function updateStations() {
    const active = lineById(game, activeLine), terminal = activeEnd === 'head' ? active.stops[0] : active.stops.at(-1);
    for (const station of game.stations) {
        const node = stationNodes.get(station.id);
        const served = game.lines.some(line => line.trains.length && line.stops.includes(station.id));
        node.count.textContent = String(station.waiting.length);
        node.group.classList.toggle('served', served);
        node.group.classList.toggle('selected', station.id === selectedStation);
        node.group.classList.toggle('crowded', station.waiting.length >= 6);
        node.group.classList.toggle('terminal', building && station.id === terminal);
        node.group.style.setProperty('--route-color', active.color);
        node.group.setAttribute('aria-label', station.name + ', ' + station.waiting.length + ' waiting, ' + (served ? 'served' : 'unconnected'));
    }
}
function updateInspector() {
    const station = stationById(game, selectedStation), lines = game.lines.filter(line => line.stops.includes(station.id));
    $('station-name').textContent = station.name; $('station-code').textContent = station.id.slice(0, 3).toUpperCase();
    $('station-service').textContent = lines.length ? lines.map(line => line.name).join(' · ') : 'Unconnected district';
    $('station-waiting').textContent = station.waiting.length; $('station-served').textContent = station.served;
    const destinations = new Map();
    for (const rider of station.waiting) destinations.set(rider.destination, (destinations.get(rider.destination) || 0) + 1);
    const list = $('station-demand'); list.replaceChildren();
    if (!destinations.size) { const p = document.createElement('p'); p.textContent = 'No passengers waiting.'; list.append(p); }
    for (const [id, count] of [...destinations].sort((a, b) => b[1] - a[1])) {
        const row = document.createElement('div'); row.className = 'demand-row';
        const name = document.createElement('span'); name.textContent = '→ ' + stationById(game, id).name;
        const journey = routeDetails(game, station.id, id), hint = document.createElement('small');
        hint.textContent = journey ? '~' + Math.ceil(journey.seconds) + 's · ' + (journey.transfers ? journey.transfers + ' transfer' + (journey.transfers > 1 ? 's' : '') : 'direct') : 'No active connection';
        name.append(hint);
        const total = document.createElement('b'); total.textContent = count; row.append(name, total); list.append(row);
    }
}
function updatePressure() {
    const pressure = networkPressure(game), selected = pressure.find(station => station.id === selectedStation), worst = pressure[0];
    const urgent = pressure.reduce((sum, station) => sum + station.urgent, 0), stranded = pressure.reduce((sum, station) => sum + station.stranded, 0);
    $('urgent-total').textContent = urgent; $('stranded-total').textContent = stranded;
    $('priority-station').textContent = worst.waiting ? stationById(game, worst.id).name + ' · ' + worst.waiting + ' waiting' : 'No stations under pressure';
    $('priority-detail').textContent = worst.waiting ? worst.urgent + ' urgent · ' + worst.stranded + ' without a route' : 'Network clear';
    $('inspect-priority').disabled = !worst.waiting || game.state === 'finished';
    $('patience-label').textContent = selected.waiting ? 'Oldest rider leaves in ' + Math.ceil(selected.remaining) + 's' : 'No waiting riders';
    $('patience-meter').style.width = selected.waiting ? selected.remaining / selected.patience * 100 + '%' : '0%';
    $('patience-meter').classList.toggle('danger', selected.urgent > 0);
    for (const station of pressure) stationNodes.get(station.id).group.classList.toggle('urgent-queue', station.urgent > 0);
}
$('inspect-priority').addEventListener('click', () => {
    const worst = networkPressure(game)[0];
    if (!worst.waiting || game.state === 'finished') return;
    building = false; hoveredStation = null; selectedStation = worst.id;
    renderBuildPreview(); updateHud();
});
function updateHud() {
    const totals = stats(game), line = lineById(game, activeLine);
    const interval = serviceInterval(game, line);
    $('line-frequency').textContent = Number.isFinite(interval) ? line.capacity + ' seats per train · ~' + Math.ceil(interval) + 's between services' : 'No active service on this line';
    $('timer').textContent = clock(game.config.seconds - game.elapsed);
    $('delivered').textContent = String(game.delivered).padStart(2, '0') + ' / ' + game.config.target;
    $('budget').textContent = game.budget + ' CR'; $('missed').textContent = game.missed + ' / ' + game.config.missedLimit;
    $('scenario').value = game.scenario;
    const freePlanning = game.state === 'planning' && !game.dailyKey;
    $('scenario').disabled = !freePlanning;
    $('save-plan').disabled = !freePlanning;
    $('load-plan').disabled = !freePlanning || !savedPlan;
    $('plan-status').textContent = game.dailyKey ? 'Daily challenge starts from a fresh network.' : savedPlan ? 'Saved: ' + savedPlan.scenario.replace(/^./, letter => letter.toUpperCase()) : 'Save a layout before starting.';
    $('daily-mode').textContent = game.dailyKey ? 'Exit daily challenge' : 'Play daily challenge';
    $('daily-mode').disabled = game.state !== 'planning';
    $('daily-label').hidden = !game.dailyKey;
    $('daily-label').textContent = game.dailyKey ? 'DAILY / ' + game.dailyKey : '';
    $('best-record').textContent = (game.dailyKey ? 'DAILY BEST: ' : 'PERSONAL BEST: ') + (records[recordKey()] ? records[recordKey()].score + ' PTS' : '—');
    $('map-title').textContent = game.scenario === 'waterfront' ? 'The waterfront network.' : game.config.name + ' network.';
    $('waiting').textContent = totals.waiting; $('onboard').textContent = totals.onboard;
    $('fleet-size').textContent = totals.trains + (totals.trains === 1 ? ' TRAIN' : ' TRAINS');
    $('connected').textContent = totals.connected + ' / ' + game.stations.length + ' stations connected';
    $('load-meter').style.width = Math.min(100, totals.waiting / 24 * 100) + '%';
    $('load-meter').classList.toggle('danger', totals.waiting >= 18);
    $('state-tag').textContent = game.state.toUpperCase(); $('active-mode').textContent = building ? 'BUILD' : 'INSPECT';
    $('message').textContent = game.message;
    const incident = activeIncident(game);
    $('service-alert').hidden = !incident || game.state === 'finished';
    if (incident) {
        $('alert-title').textContent = incident.title + ' · ' + clock(incident.at + incident.duration - game.elapsed);
        $('alert-detail').textContent = incident.detail;
    }
    $('start').textContent = game.state === 'playing' ? 'Pause shift' : game.state === 'paused' ? 'Resume shift →' : 'Start shift →';
    $('start').disabled = game.state === 'finished';
    $('speed-cycle').textContent = speed + '×';
    $('speed-cycle').setAttribute('aria-label', 'Simulation speed ' + speed + ' times');
    $('speed-cycle').disabled = game.state === 'finished';
    $('dispatch').disabled = game.state === 'finished' || line.stops.length < 2 || line.trains.length >= 3 || game.budget < TRAIN_COST;
    $('undo').disabled = game.state === 'finished' || line.trains.length > 0 || line.stops.length === 0;
    const carriagePrice = carriageCost(line), station = stationById(game, selectedStation), shelterPrice = shelterCost(station);
    $('carriage-cost').textContent = !line.trains.length ? 'Dispatch a train first' : carriagePrice === null ? '16 seats · maximum' : carriagePrice + ' CR · ' + line.capacity + ' → ' + (line.capacity + 4) + ' seats';
    $('upgrade-carriages').disabled = game.state === 'finished' || !line.trains.length || carriagePrice === null || carriagePrice > game.budget;
    $('shelter-cost').textContent = shelterPrice === null ? '95s patience · maximum' : shelterPrice + ' CR · ' + (MAX_WAIT + station.shelter * 15) + ' → ' + (MAX_WAIT + (station.shelter + 1) * 15) + 's patience';
    $('upgrade-shelter').disabled = game.state === 'finished' || shelterPrice === null || shelterPrice > game.budget;
    $('inspect').textContent = building ? 'Inspect stations instead' : 'Return to route builder';
    $('inspect').setAttribute('aria-pressed', String(!building));
    $('shift-result').hidden = game.state !== 'finished';
    if (game.state === 'finished') {
        $('result-title').textContent = game.outcome === 'overload' ? 'Network overloaded.' : game.outcome === 'success' ? 'Service target reached.' : 'Target missed.';
        const result = recordShift();
        $('result-detail').textContent = game.delivered + ' / ' + game.config.target + ' delivered · ' + game.missed + ' missed · ' + game.budget + ' credits left.';
        $('result-score').textContent = result.score + ' PTS';
        $('result-efficiency').textContent = result.efficiency + '%';
        $('result-best').textContent = records[recordKey()].score + ' PTS';
    }
    updateFleet();
    updateStations(); updateInspector(); updatePressure();
}
function toggleShift() {
    if (game.state === 'playing') pauseGame(game); else startGame(game);
    updateHud();
}
function setGame(next) {
    game = next; activeLine = 'green'; selectedStation = 'central'; building = true; activeEnd = 'tail'; hoveredStation = null;
    recorded = false;
    $('trains').replaceChildren(); trainNodes.clear();
    renderTopology(); updateHud();
}
function reset(scenario) {
    if (game.dailyKey && typeof scenario !== 'string') { setGame(createDailyGame(game.dailyKey)); return; }
    const chosen = typeof scenario === 'string' ? scenario : game.scenario;
    setGame(createGame(Date.now(), chosen));
}
$('daily-mode').addEventListener('click', () => {
    if (game.state !== 'planning') return;
    setGame(game.dailyKey ? createGame(Date.now(), game.scenario) : createDailyGame());
});
$('save-plan').addEventListener('click', saveBlueprint);
$('load-plan').addEventListener('click', loadBlueprint);
$('start').addEventListener('click', toggleShift);
$('reset').addEventListener('click', reset); $('again').addEventListener('click', reset);
$('scenario').addEventListener('change', event => reset(event.target.value));
$('inspect').addEventListener('click', () => { building = !building; hoveredStation = null; renderBuildPreview(); updateHud(); });
$('line-end').addEventListener('click', () => { activeEnd = activeEnd === 'head' ? 'tail' : 'head'; renderBuildPreview(); updateHud(); });
$('dispatch').addEventListener('click', () => { dispatchTrain(game, activeLine); renderTopology(); updateHud(); });
$('undo').addEventListener('click', () => { undoStop(game, activeLine, activeEnd); renderTopology(); updateHud(); });
$('upgrade-carriages').addEventListener('click', () => { upgradeCarriages(game, activeLine); updateHud(); });
$('upgrade-shelter').addEventListener('click', () => { upgradeShelter(game, selectedStation); updateHud(); });
window.addEventListener('keydown', event => {
    if (event.key === ' ' && !event.repeat && event.target === document.body) { event.preventDefault(); toggleShift(); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && game.state === 'playing') { pauseGame(game); updateHud(); } });
function frame(time) {
    const dt = Math.min(.15, (time - lastTime) / 1000 || 0); lastTime = time;
    for (let step = 0; step < speed; step++) stepGame(game, dt);
    renderTrains();
    if (time - lastHud > 125) { lastHud = time; updateHud(); }
    requestAnimationFrame(frame);
}
buildStations(); renderTopology(); updateHud(); requestAnimationFrame(frame);
$('speed-cycle').addEventListener('click', () => {
    if (game.state === 'finished') return;
    speed = speed % 3 + 1; updateHud();
});
