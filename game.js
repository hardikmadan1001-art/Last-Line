export const stationData = [
    { id: 'west', name: 'West Pier', x: 120, y: 340 },
    { id: 'market', name: 'Night Market', x: 300, y: 340 },
    { id: 'central', name: 'Central', x: 500, y: 340 },
    { id: 'museum', name: 'Museum', x: 680, y: 250 },
    { id: 'harbor', name: 'Harbor', x: 820, y: 340 },
    { id: 'hill', name: 'Hilltop', x: 300, y: 120 },
    { id: 'university', name: 'University', x: 500, y: 120 },
    { id: 'north', name: 'North Gate', x: 700, y: 100 },
    { id: 'garden', name: 'Botanical', x: 300, y: 540 },
    { id: 'south', name: 'Southbank', x: 500, y: 550 },
    { id: 'depot', name: 'Terminal', x: 790, y: 560 },
    { id: 'oldtown', name: 'Old Town', x: 120, y: 140 }
];
export const lineData = [
    { id: 'red', name: 'A / Crimson', color: '#c64e48' },
    { id: 'blue', name: 'B / Indigo', color: '#3d71b7' },
    { id: 'green', name: 'C / Jade', color: '#49836a' },
    { id: 'amber', name: 'D / Amber', color: '#df9c42' }
];
export const SHIFT_SECONDS = 180;
export const TRAIN_COST = 60;
export const MAX_WAIT = 65;
export const MAX_MISSED = 18;
export const scenarios = {
    waterfront: { name: 'Waterfront', seconds: SHIFT_SECONDS, budget: 180, missedLimit: MAX_MISSED, target: 40, spawnRate: 2.6, hotspot: null, note: 'Balance the whole network.' },
    rush: { name: 'Rush Hour', seconds: 150, budget: 170, missedLimit: 14, target: 42, spawnRate: 2.05, hotspot: 'central', note: 'Central station draws heavy commuter demand.', incident: { at: 45, duration: 20, line: 'blue', speed: .45, title: 'Indigo signal failure', detail: 'Indigo service is running at reduced speed.' } },
    festival: { name: 'Night Festival', seconds: 210, budget: 230, missedLimit: 20, target: 55, spawnRate: 2.4, hotspot: 'market', note: 'Late-night crowds head to the market.', incident: { at: 40, duration: 25, spawnMultiplier: .5, title: 'Festival gates open', detail: 'Expect twice the normal passenger demand.' } }
};
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function randomGenerator(seed) {
    let value = seed >>> 0;
    return () => ((value = (Math.imul(value, 1664525) + 1013904223) >>> 0) / 4294967296);
}
export function createGame(seed = Date.now(), scenario = 'waterfront') {
    if (!Object.hasOwn(scenarios, scenario)) scenario = 'waterfront';
    const config = scenarios[scenario];
    const stations = stationData.map(station => ({ ...station, waiting: [], served: 0, shelter: 0 }));
    const lines = lineData.map(line => ({ ...line, stops: [], trains: [], capacity: 8 }));
    lines[0].stops = ['west', 'market', 'central', 'museum'];
    lines[1].stops = ['university', 'central', 'south'];
    const game = { stations, lines, scenario, config, random: randomGenerator(seed), budget: config.budget, elapsed: 0,
        delivered: 0, missed: 0, spawned: 0, nextPassenger: 1, nextTrain: 1,
        nextSpawn: 1, state: 'planning', message: config.note };
    dispatchTrain(game, 'red', true);
    dispatchTrain(game, 'blue', true);
    addPassenger(game, 'west', 'museum');
    addPassenger(game, 'market', 'south');
    addPassenger(game, 'university', 'west');
    addPassenger(game, 'hill', 'central');
    return game;
}
export function localDay(date = new Date()) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}
export function createDailyGame(day = localDay()) {
    const date = new Date(day + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return null;
    const number = Math.floor(date.getTime() / 86400000), keys = Object.keys(scenarios);
    const scenario = keys[((number % keys.length) + keys.length) % keys.length];
    const game = createGame(Math.imul(number, 2654435761) >>> 0, scenario);
    game.dailyKey = day;
    game.message = 'Daily challenge · ' + game.config.name + ' · Same demand on every replay.';
    return game;
}
export const stationById = (game, id) => game.stations.find(station => station.id === id);
export const lineById = (game, id) => game.lines.find(line => line.id === id);
export function connectionCost(game, from, to) {
    const a = stationById(game, from), b = stationById(game, to);
    return a && b && a !== b ? 8 + Math.ceil(distance(a, b) / 35) : 0;
}
export function extensionCost(game, lineId, stationId, end = 'tail') {
    const line = lineById(game, lineId), station = stationById(game, stationId);
    if (!line || !station || game.state === 'finished' || line.stops.includes(stationId) || line.stops.length >= 8) return null;
    const terminal = end === 'head' ? line.stops[0] : line.stops.at(-1);
    return terminal ? connectionCost(game, terminal, stationId) : 0;
}
export function addStop(game, lineId, stationId, end = 'tail') {
    const line = lineById(game, lineId), station = stationById(game, stationId);
    const cost = extensionCost(game, lineId, stationId, end);
    if (cost === null) return false;
    if (cost > game.budget) { game.message = 'Not enough credits to extend this line.'; return false; }
    if (end === 'head') {
        line.stops.unshift(stationId);
        for (const train of line.trains) train.at++;
    } else line.stops.push(stationId);
    game.budget -= cost;
    game.message = station.name + ' added to ' + line.name + ' · ' + cost + ' CR';
    return true;
}
export function undoStop(game, lineId, end = 'tail') {
    const line = lineById(game, lineId);
    if (!line || line.trains.length || !line.stops.length || game.state === 'finished') return false;
    const removed = end === 'head' ? line.stops.shift() : line.stops.pop();
    const terminal = end === 'head' ? line.stops[0] : line.stops.at(-1);
    if (terminal) game.budget += connectionCost(game, terminal, removed);
    game.message = 'Removed ' + stationById(game, removed).name;
    return true;
}
function dispatchSlot(game, line) {
    if (!line.trains.length) return { at: 0, dir: 1, progress: 0 };
    const offsets = [0];
    for (let i = 1; i < line.stops.length; i++) offsets.push(offsets.at(-1) + distance(stationById(game, line.stops[i - 1]), stationById(game, line.stops[i])));
    const end = offsets.at(-1), loop = end * 2;
    const phases = line.trains.map(train => {
        const next = train.at + train.dir;
        const position = offsets[train.at] + (next >= 0 && next < offsets.length ? (offsets[next] - offsets[train.at]) * train.progress : 0);
        return (train.dir > 0 ? position : loop - position) % loop;
    }).sort((a, b) => a - b);
    let phase = 0, gap = -1;
    for (let i = 0; i < phases.length; i++) {
        const next = phases[i + 1] ?? phases[0] + loop;
        if (next - phases[i] > gap) { gap = next - phases[i]; phase = (phases[i] + gap / 2) % loop; }
    }
    const dir = phase < end ? 1 : -1, position = dir === 1 ? phase : loop - phase;
    const exact = offsets.findIndex(value => Math.abs(value - position) < .0001);
    if (exact >= 0) return { at: exact, dir, progress: 0 };
    const upper = offsets.findIndex(value => value > position), lower = upper - 1;
    const fraction = (position - offsets[lower]) / (offsets[upper] - offsets[lower]);
    return { at: dir === 1 ? lower : upper, dir, progress: dir === 1 ? fraction : 1 - fraction };
}
export function dispatchTrain(game, lineId, initial = false) {
    const line = lineById(game, lineId);
    if (!line || line.stops.length < 2 || line.trains.length >= 3 || game.state === 'finished') return false;
    if (!initial && game.budget < TRAIN_COST) { game.message = 'A new train costs ' + TRAIN_COST + ' credits.'; return false; }
    const slot = dispatchSlot(game, line);
    line.trains.push({ id: game.nextTrain++, ...slot, dwell: 0, hold: 0, capacity: line.capacity, riders: [] });
    if (!initial) { game.budget -= TRAIN_COST; game.message = 'Train dispatched in the largest service gap on ' + line.name; }
    return true;
}
export function toggleHold(game, lineId, trainId) {
    const train = lineById(game, lineId)?.trains.find(train => train.id === trainId);
    if (!train || game.state === 'planning' || game.state === 'finished') return false;
    train.hold = train.hold > 0 ? 0 : 5;
    game.message = train.hold ? 'Train ' + train.id + ' will hold at the next platform.' : 'Train ' + train.id + ' released.';
    return true;
}
export function carriageCost(line) {
    return line && line.capacity < 16 ? 45 + (line.capacity - 8) * 5 : null;
}
export function upgradeCarriages(game, lineId) {
    const line = lineById(game, lineId), cost = carriageCost(line);
    if (cost === null || !line.trains.length || game.budget < cost || game.state === 'finished') return false;
    game.budget -= cost; line.capacity += 4;
    for (const train of line.trains) train.capacity = line.capacity;
    game.message = line.name + ' now carries ' + line.capacity + ' riders per train.';
    return true;
}
export function shelterCost(station) {
    return station && station.shelter < 2 ? 35 + station.shelter * 15 : null;
}
export function upgradeShelter(game, stationId) {
    const station = stationById(game, stationId), cost = shelterCost(station);
    if (cost === null || game.budget < cost || game.state === 'finished') return false;
    game.budget -= cost; station.shelter++;
    game.message = station.name + ' waiting facilities upgraded.';
    return true;
}
export function addPassenger(game, origin, destination) {
    const stop = stationById(game, origin);
    if (!stop || !stationById(game, destination) || origin === destination) return false;
    stop.waiting.push({ id: game.nextPassenger++, destination, born: game.elapsed });
    game.spawned++;
    return true;
}
function tripTime(game, line, from, to) {
    const incident = activeIncident(game);
    const speed = incident?.line === line.id ? incident.speed : 1;
    return distance(stationById(game, from), stationById(game, to)) / (85 * speed) + .55;
}
export function serviceInterval(game, line) {
    if (!line?.trains.length) return Infinity;
    let loop = 0;
    for (let i = 1; i < line.stops.length; i++) loop += 2 * tripTime(game, line, line.stops[i - 1], line.stops[i]);
    return loop / line.trains.length;
}
export function routeDetails(game, from, to, currentLine = null) {
    if (!stationById(game, from) || !stationById(game, to)) return null;
    if (from === to) return { path: [from], seconds: 0, transfers: 0 };
    const edges = new Map(game.stations.map(station => [station.id, []]));
    for (const line of game.lines) {
        if (!line.trains.length) continue;
        const wait = serviceInterval(game, line) / 2;
        for (let i = 1; i < line.stops.length; i++) {
            const a = line.stops[i - 1], b = line.stops[i], time = tripTime(game, line, a, b);
            edges.get(a).push({ to: b, line: line.id, time, wait });
            edges.get(b).push({ to: a, line: line.id, time, wait });
        }
    }
    const queue = [{ path: [from], line: currentLine, seconds: 0, transfers: 0 }], visited = new Set();
    while (queue.length) {
        queue.sort((a, b) => b.seconds - a.seconds);
        const candidate = queue.pop(), station = candidate.path.at(-1), key = station + ':' + candidate.line;
        if (visited.has(key)) continue;
        if (station === to) return candidate;
        visited.add(key);
        for (const edge of edges.get(station)) {
            const boarding = candidate.line !== edge.line;
            const transfer = boarding && candidate.line !== null;
            queue.push({ path: [...candidate.path, edge.to], line: edge.line,
                seconds: candidate.seconds + edge.time + (boarding ? edge.wait : 0) + (transfer ? 2 : 0),
                transfers: candidate.transfers + Number(transfer) });
        }
    }
    return null;
}
export function route(game, from, to, currentLine = null) {
    return routeDetails(game, from, to, currentLine)?.path ?? null;
}
function nextStop(line, train) {
    if (train.at + train.dir < 0 || train.at + train.dir >= line.stops.length) train.dir *= -1;
    return train.at + train.dir;
}
function serve(game, line, train) {
    const station = stationById(game, line.stops[train.at]), next = line.stops[nextStop(line, train)];
    const aboard = [];
    for (const rider of train.riders) {
        if (rider.destination === station.id) {
            game.delivered++; game.budget += 8; station.served++;
        } else if (route(game, station.id, rider.destination, line.id)?.[1] !== next) station.waiting.push(rider);
        else aboard.push(rider);
    }
    train.riders = aboard;
    const waiting = [];
    for (const rider of station.waiting) {
        if (train.riders.length < train.capacity && route(game, station.id, rider.destination, line.id)?.[1] === next) train.riders.push(rider);
        else waiting.push(rider);
    }
    station.waiting = waiting;
}
export function trainPosition(game, line, train) {
    const a = stationById(game, line.stops[train.at]);
    const next = train.at + train.dir;
    const b = stationById(game, line.stops[next >= 0 && next < line.stops.length ? next : train.at - train.dir]);
    return { x: a.x + (b.x - a.x) * train.progress, y: a.y + (b.y - a.y) * train.progress };
}
export function activeIncident(game) {
    const incident = game.config.incident;
    return incident && game.elapsed >= incident.at && game.elapsed < incident.at + incident.duration ? incident : null;
}
function moveTrain(game, line, train, dt) {
    if (train.progress === 0 && train.hold > 0) { train.hold = Math.max(0, train.hold - dt); return; }
    if (train.dwell > 0) { train.dwell = Math.max(0, train.dwell - dt); return; }
    if (train.progress === 0) serve(game, line, train);
    const next = nextStop(line, train), a = stationById(game, line.stops[train.at]), b = stationById(game, line.stops[next]);
    const incident = activeIncident(game);
    const speed = incident?.line === line.id ? incident.speed : 1;
    train.progress += dt * 85 * speed / Math.max(1, distance(a, b));
    if (train.progress >= 1) {
        train.at = next; train.progress = 0; train.dwell = .55;
        serve(game, line, train);
    }
}
export function startGame(game) { if (game.state === 'planning' || game.state === 'paused') game.state = 'playing'; }
export function pauseGame(game) { if (game.state === 'playing') game.state = 'paused'; }
export function shiftOutcome(game) {
    if (game.missed >= game.config.missedLimit) return 'overload';
    if (game.elapsed < game.config.seconds) return null;
    return game.delivered >= game.config.target ? 'success' : 'shortfall';
}
export function stepGame(game, dt) {
    if (game.state !== 'playing') return;
    dt = Math.min(.15, Math.max(0, dt)); game.elapsed = Math.min(game.config.seconds, game.elapsed + dt);
    while (game.elapsed >= game.nextSpawn) {
        const origin = game.stations[Math.floor(game.random() * game.stations.length)];
        const destinations = game.stations.filter(station => station.id !== origin.id);
        const hotspot = game.config.hotspot && origin.id !== game.config.hotspot && game.random() < .38;
        const destination = hotspot ? game.config.hotspot : destinations[Math.floor(game.random() * destinations.length)].id;
        addPassenger(game, origin.id, destination);
        const multiplier = activeIncident(game)?.spawnMultiplier ?? 1;
        game.nextSpawn += Math.max(.8, game.config.spawnRate - game.elapsed / 100) * multiplier;
    }
    for (const line of game.lines) for (const train of line.trains) moveTrain(game, line, train, dt);
    for (const station of game.stations) {
        const waiting = station.waiting.filter(rider => game.elapsed - rider.born < MAX_WAIT + station.shelter * 15);
        game.missed += station.waiting.length - waiting.length;
        station.waiting = waiting;
    }
    const outcome = shiftOutcome(game);
    if (outcome) {
        game.state = 'finished'; game.outcome = outcome;
        game.message = outcome === 'overload' ? 'Network overloaded.' : outcome === 'success' ? 'Service target met.' : 'Shift ended before the service target was met.';
    }
}
export function stats(game) {
    return {
        waiting: game.stations.reduce((sum, station) => sum + station.waiting.length, 0),
        trains: game.lines.reduce((sum, line) => sum + line.trains.length, 0),
        onboard: game.lines.reduce((sum, line) => sum + line.trains.reduce((riders, train) => riders + train.riders.length, 0), 0),
        connected: game.stations.filter(station => game.lines.some(line => line.trains.length && line.stops.includes(station.id))).length
    };
}

export function report(game) {
    const efficiency = game.spawned ? Math.round(game.delivered / game.spawned * 100) : 0;
    const score = Math.max(0, game.delivered * 10 - game.missed * 12 + (game.outcome === 'success' ? 100 : 0));
    return { scenario: game.scenario, score, efficiency, delivered: game.delivered, missed: game.missed, outcome: game.outcome };
}
export function bestResult(previous, result) {
    if (!previous || result.score > previous.score || (result.score === previous.score && result.efficiency > previous.efficiency)) return result;
    return previous;
}

export function exportPlan(game) {
    if (game.state !== 'planning' || game.dailyKey) return null;
    return {
        version: 1, scenario: game.scenario,
        lines: game.lines.map(line => ({ id: line.id, stops: [...line.stops], trains: line.trains.length, capacity: line.capacity })),
        shelters: game.stations.filter(station => station.shelter).map(station => ({ id: station.id, level: station.shelter }))
    };
}
export function restorePlan(plan, seed = Date.now()) {
    if (plan?.version !== 1 || !Object.hasOwn(scenarios, plan.scenario) || !Array.isArray(plan.lines) || plan.lines.length !== lineData.length || !Array.isArray(plan.shelters)) return null;
    const game = createGame(seed, plan.scenario);
    const seen = new Set();
    for (const saved of plan.lines) {
        const line = lineById(game, saved?.id), stops = saved?.stops;
        if (!line || seen.has(line.id) || !Array.isArray(stops) || stops.length > 8 || new Set(stops).size !== stops.length || !stops.every(id => stationById(game, id))) return null;
        if (!Number.isInteger(saved.trains) || saved.trains < line.trains.length || saved.trains > 3 || ![8, 12, 16].includes(saved.capacity)) return null;
        seen.add(line.id);
        const base = [...line.stops];
        const offset = base.length ? stops.indexOf(base[0]) : 0;
        if (offset < 0 || !base.every((id, index) => stops[offset + index] === id)) return null;
        for (const id of stops.slice(0, offset).reverse()) if (!addStop(game, line.id, id, 'head')) return null;
        for (const id of stops.slice(offset + base.length)) if (!addStop(game, line.id, id)) return null;
        while (line.trains.length < saved.trains) if (!dispatchTrain(game, line.id)) return null;
        while (line.capacity < saved.capacity) if (!upgradeCarriages(game, line.id)) return null;
    }
    seen.clear();
    for (const saved of plan.shelters) {
        if (!stationById(game, saved?.id) || seen.has(saved.id) || ![1, 2].includes(saved.level)) return null;
        seen.add(saved.id);
        for (let level = 0; level < saved.level; level++) if (!upgradeShelter(game, saved.id)) return null;
    }
    game.message = 'Saved network loaded. Ready for a new shift.';
    return game;
}

export function stationPressure(game, id) {
    const station = stationById(game, id);
    if (!station) return null;
    const patience = MAX_WAIT + station.shelter * 15, connections = new Map();
    let urgent = 0, stranded = 0, remaining = patience;
    for (const rider of station.waiting) {
        const seconds = Math.max(0, patience - (game.elapsed - rider.born));
        remaining = Math.min(remaining, seconds);
        if (seconds <= 15) urgent++;
        if (!connections.has(rider.destination)) connections.set(rider.destination, Boolean(route(game, id, rider.destination)));
        if (!connections.get(rider.destination)) stranded++;
    }
    return { id, waiting: station.waiting.length, urgent, stranded, remaining, patience };
}
export function networkPressure(game) {
    const stations = game.stations.map(station => stationPressure(game, station.id));
    const rank = station => station.urgent * 4 + station.stranded * 2 + station.waiting;
    return stations.sort((a, b) => rank(b) - rank(a) || a.remaining - b.remaining);
}
