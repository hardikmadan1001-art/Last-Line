import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, createDailyGame, localDay, addStop, undoStop, dispatchTrain, toggleHold, connectionCost, extensionCost, route, routeDetails, serviceInterval, addPassenger, startGame, pauseGame, stepGame, stats, stationById, trainPosition, carriageCost, upgradeCarriages, shelterCost, upgradeShelter, report, bestResult, exportPlan, restorePlan, stationPressure, networkPressure, TRAIN_COST, SHIFT_SECONDS, MAX_WAIT } from '../game.js';

function advance(game, seconds) {
    const steps = Math.ceil(seconds / .1);
    for (let i = 0; i < steps; i++) stepGame(game, .1);
}

test('starter train lines connect six stations and support interchanges', () => {
    const game = createGame(42);
    assert.equal(game.budget, 180);
    assert.equal(stats(game).connected, 6);
    assert.equal(stats(game).trains, 2);
    assert.deepEqual(route(game, 'west', 'south'), ['west', 'market', 'central', 'south']);
    assert.equal(route(game, 'hill', 'central'), null);
});

test('build, undo and dispatch charge the correct budget and unlock travel', () => {
    const game = createGame(42);
    assert.ok(addStop(game, 'green', 'hill'));
    const cost = connectionCost(game, 'hill', 'central');
    assert.ok(addStop(game, 'green', 'central'));
    assert.equal(game.budget, 180 - cost);
    assert.equal(addStop(game, 'green', 'hill'), false);
    assert.equal(route(game, 'hill', 'central'), null);
    assert.ok(undoStop(game, 'green'));
    assert.equal(game.budget, 180);
    assert.ok(addStop(game, 'green', 'central'));
    assert.ok(dispatchTrain(game, 'green'));
    assert.equal(game.budget, 180 - cost - TRAIN_COST);
    assert.deepEqual(route(game, 'hill', 'west'), ['hill', 'central', 'market', 'west']);
    assert.equal(undoStop(game, 'green'), false);
});

test('trains move, transfer passengers, and earn fares only when they arrive', () => {
    const game = createGame(42);
    game.nextSpawn = Infinity;
    startGame(game);
    const train = game.lines[0].trains[0], initial = trainPosition(game, game.lines[0], train);
    stepGame(game, .1);
    assert.ok(trainPosition(game, game.lines[0], train).x > initial.x);
    assert.equal(game.delivered, 0);
    advance(game, 30);
    assert.equal(game.delivered, 3);
    assert.equal(game.budget, 180 + 3 * 8);
    assert.equal(stats(game).waiting, 1);
    assert.equal(stats(game).onboard, 0);
});

test('train capacity leaves excess riders at the origin', () => {
    const game = createGame(42);
    for (let i = 0; i < 10; i++) assert.ok(addPassenger(game, 'west', 'central'));
    startGame(game); stepGame(game, .1);
    const train = game.lines[0].trains[0];
    assert.equal(train.riders.length, train.capacity);
    assert.equal(stationById(game, 'west').waiting.length, 3);
});

test('paused simulations do not consume time, and the last train ends the shift', () => {
    const game = createGame(42);
    startGame(game); stepGame(game, .1); pauseGame(game);
    const elapsed = game.elapsed; stepGame(game, .1);
    assert.equal(game.elapsed, elapsed);
    startGame(game); game.elapsed = SHIFT_SECONDS - .02; game.nextSpawn = Infinity;
    stepGame(game, .1);
    assert.equal(game.state, 'finished');
    assert.equal(game.elapsed, SHIFT_SECONDS);
});

test('stranded passengers expire rather than being counted as delivered', () => {
    const game = createGame(42);
    game.nextSpawn = Infinity;
    startGame(game); game.elapsed = 64.99; stepGame(game, .1);
    assert.equal(stationById(game, 'hill').waiting.length, 0);
    assert.ok(game.missed >= 1);
    assert.equal(game.delivered, 0);
});

test('a seed produces identical passenger demand', () => {
    const a = createGame(7), b = createGame(7);
    startGame(a); startGame(b); advance(a, 20); advance(b, 20);
    assert.deepEqual(a.stations.map(s => s.waiting), b.stations.map(s => s.waiting));
    assert.equal(a.budget, b.budget);
});

test('extending the head of an active line preserves the moving train position', () => {
    const game = createGame(42), line = game.lines[0], train = line.trains[0];
    startGame(game); advance(game, 1);
    const before = trainPosition(game, line, train), budget = game.budget;
    const cost = extensionCost(game, 'red', 'oldtown', 'head');
    assert.equal(cost, connectionCost(game, 'west', 'oldtown'));
    assert.ok(addStop(game, 'red', 'oldtown', 'head'));
    assert.deepEqual(trainPosition(game, line, train), before);
    assert.equal(line.stops[0], 'oldtown'); assert.equal(game.budget, budget - cost);
    assert.equal(extensionCost(game, 'red', 'oldtown'), null);
    assert.deepEqual(route(game, 'oldtown', 'central'), ['oldtown', 'west', 'market', 'central']);
});

test('undo from the head refunds the exact cost of an unused connection', () => {
    const game = createGame(42);
    assert.ok(addStop(game, 'amber', 'central'));
    assert.ok(addStop(game, 'amber', 'oldtown', 'head'));
    assert.ok(undoStop(game, 'amber', 'head'));
    assert.deepEqual(game.lines[3].stops, ['central']);
    assert.equal(game.budget, 180);
});

test('carriage upgrades affect current and future trains without duplicating riders', () => {
    const game = createGame(42), line = game.lines[0];
    startGame(game); stepGame(game, .1);
    const riders = line.trains[0].riders.length;
    assert.equal(carriageCost(line), 45);
    assert.ok(upgradeCarriages(game, 'red'));
    assert.equal(line.capacity, 12); assert.equal(line.trains[0].capacity, 12);
    assert.equal(line.trains[0].riders.length, riders);
    assert.equal(game.budget, 135);
    assert.ok(dispatchTrain(game, 'red')); assert.equal(line.trains[1].capacity, 12);
    assert.ok(upgradeCarriages(game, 'red')); assert.equal(line.capacity, 16);
    assert.equal(carriageCost(line), null); assert.equal(upgradeCarriages(game, 'red'), false);
    assert.equal(upgradeCarriages(game, 'green'), false);
});

test('station shelters improve actual passenger patience at a budget cost', () => {
    const game = createGame(42), hill = stationById(game, 'hill');
    assert.equal(shelterCost(hill), 35); assert.ok(upgradeShelter(game, 'hill'));
    assert.equal(game.budget, 145); assert.equal(hill.shelter, 1);
    game.nextSpawn = Infinity; startGame(game); game.elapsed = MAX_WAIT - .02; stepGame(game, .1);
    assert.equal(hill.waiting.length, 1);
    game.elapsed = MAX_WAIT + 15 - .02; stepGame(game, .1);
    assert.equal(hill.waiting.length, 0);
    assert.ok(upgradeShelter(game, 'hill')); assert.equal(hill.shelter, 2);
    assert.equal(shelterCost(hill), null); assert.equal(upgradeShelter(game, 'hill'), false);
});

test('scenario selection changes the clock, budget and service target', () => {
    const rush = createGame(42, 'rush'), festival = createGame(42, 'festival');
    assert.equal(rush.budget, 170); assert.equal(rush.config.seconds, 150);
    assert.equal(rush.config.missedLimit, 14); assert.equal(rush.config.target, 42);
    assert.equal(festival.budget, 230); assert.equal(festival.config.hotspot, 'market');
    assert.equal(createGame(42, 'unknown').scenario, 'waterfront');
});

test('shift ends at its target with an explicit success or shortfall', () => {
    for (const delivered of [41, 42]) {
        const game = createGame(42, 'rush');
        game.nextSpawn = Infinity; game.delivered = delivered;
        startGame(game); game.elapsed = game.config.seconds - .01; stepGame(game, .1);
        assert.equal(game.state, 'finished');
        assert.equal(game.outcome, delivered >= 42 ? 'success' : 'shortfall');
    }
});

test('rush hour has a stricter overload limit', () => {
    const game = createGame(42, 'rush');
    startGame(game); game.missed = 14; stepGame(game, .1);
    assert.equal(game.outcome, 'overload'); assert.equal(game.state, 'finished');
});

test('Indigo trains slow during a signal failure and recover afterwards', () => {
    const game = createGame(55, 'rush'), blue = game.lines[1].trains[0], red = game.lines[0].trains[0];
    game.nextSpawn = Infinity; startGame(game); game.elapsed = 45;
    stepGame(game, .1);
    const slowProgress = blue.progress, redProgress = red.progress;
    game.elapsed = 65; stepGame(game, .1);
    assert.ok(Math.abs((blue.progress - slowProgress) * .45 - slowProgress) < .00001);
    assert.ok(Math.abs(red.progress - 2 * redProgress) < .00001);
});

test('festival opening doubles the arrival rate for its timed surge', () => {
    const game = createGame(55, 'festival');
    startGame(game); game.elapsed = 39.99; game.nextSpawn = 40;
    const before = game.spawned; stepGame(game, .01);
    assert.equal(game.spawned, before + 1);
    assert.ok(Math.abs(game.nextSpawn - 41) < .001);
    game.elapsed = 65; game.nextSpawn = 65; stepGame(game, 0);
    assert.ok(game.nextSpawn > 66.7);
});

test('score and efficiency reward deliveries and penalize missed riders', () => {
    const game = createGame(42, 'rush');
    game.spawned = 50; game.delivered = 42; game.missed = 5; game.outcome = 'success';
    assert.deepEqual(report(game), { scenario: 'rush', score: 460, efficiency: 84, delivered: 42, missed: 5, outcome: 'success' });
    game.delivered = 0; game.missed = 14; game.outcome = 'overload';
    assert.equal(report(game).score, 0);
});

test('personal best keeps stronger scores and uses efficiency as a tiebreak', () => {
    const old = { score: 200, efficiency: 50 }, lower = { score: 170, efficiency: 90 }, higher = { score: 210, efficiency: 40 }, tie = { score: 200, efficiency: 60 };
    assert.equal(bestResult(undefined, old), old);
    assert.equal(bestResult(old, lower), old);
    assert.equal(bestResult(old, higher), higher);
    assert.equal(bestResult(old, tie), tie);
});

test('a blueprint round trip preserves routes, trains, shelter investment and budget', () => {
    const game = createGame(23, 'festival');
    assert.ok(addStop(game, 'red', 'oldtown', 'head'));
    assert.ok(addStop(game, 'green', 'hill')); assert.ok(addStop(game, 'green', 'central'));
    assert.ok(dispatchTrain(game, 'green')); assert.ok(upgradeCarriages(game, 'red'));
    assert.ok(upgradeShelter(game, 'hill'));
    const saved = JSON.parse(JSON.stringify(exportPlan(game)));
    const next = restorePlan(saved, 12);
    assert.ok(next); assert.equal(next.budget, game.budget);
    assert.deepEqual(exportPlan(next), saved);
    assert.equal(next.state, 'planning'); assert.equal(next.elapsed, 0);
    startGame(game); assert.equal(exportPlan(game), null);
});

test('invalid or unaffordable blueprint data cannot create extra credits or trains', () => {
    const game = createGame(23), plan = exportPlan(game);
    assert.equal(restorePlan(null), null);
    const broken = structuredClone(plan); broken.lines[0].stops = ['central', 'museum'];
    assert.equal(restorePlan(broken), null);
    const expensive = structuredClone(plan); expensive.lines[0].trains = 3; expensive.lines[1].trains = 3;
    assert.equal(restorePlan(expensive), null);
    const duplicate = structuredClone(plan); duplicate.lines[2].stops = ['hill', 'hill'];
    assert.equal(restorePlan(duplicate), null);
    const injected = { ...plan, budget: 99999 };
    assert.equal(restorePlan(injected).budget, game.budget);
});

test('passengers choose a quicker journey even when it has more stops', () => {
    const game = createGame(55, 'festival');
    assert.ok(addStop(game, 'red', 'harbor'));
    for (const id of ['west', 'north', 'harbor']) assert.ok(addStop(game, 'green', id));
    assert.ok(dispatchTrain(game, 'green'));
    const journey = routeDetails(game, 'west', 'harbor');
    assert.deepEqual(journey.path, ['west', 'market', 'central', 'museum', 'harbor']);
    assert.equal(journey.transfers, 0); assert.ok(journey.seconds > 0);
    assert.equal(routeDetails(game, 'west', 'south').transfers, 1);
    assert.equal(routeDetails(game, 'west', 'garden'), null);
});

test('additional trains improve estimated service frequency and faults reduce it', () => {
    const game = createGame(42, 'rush'), line = game.lines[1];
    const original = serviceInterval(game, line);
    assert.ok(dispatchTrain(game, 'blue')); assert.equal(serviceInterval(game, line), original / 2);
    game.elapsed = 45;
    assert.ok(serviceInterval(game, line) > original / 2);
    assert.equal(serviceInterval(game, game.lines[2]), Infinity);
});

test('dispatch fills the largest route gap without moving existing trains', () => {
    const game = createGame(42, 'festival'), line = game.lines[0];
    assert.ok(dispatchTrain(game, 'red'));
    const before = line.trains.map(train => trainPosition(game, line, train));
    assert.ok(dispatchTrain(game, 'red'));
    assert.deepEqual(line.trains.slice(0, 2).map(train => trainPosition(game, line, train)), before);
    const third = trainPosition(game, line, line.trains[2]);
    assert.notDeepEqual(third, before[0]); assert.notDeepEqual(third, before[1]);
    assert.equal(dispatchTrain(game, 'red'), false);
});

test('a hold requested in motion waits for the next platform and can be released', () => {
    const game = createGame(42), line = game.lines[0], train = line.trains[0];
    game.nextSpawn = Infinity;
    assert.equal(toggleHold(game, line.id, train.id), false);
    startGame(game); advance(game, .5);
    const previous = train.progress;
    assert.ok(toggleHold(game, line.id, train.id)); stepGame(game, .1);
    assert.ok(train.progress > previous); assert.equal(train.hold, 5);
    for (let i = 0; i < 40 && train.progress !== 0; i++) stepGame(game, .1);
    assert.equal(train.progress, 0); const platform = train.at;
    advance(game, 1); assert.equal(train.at, platform); assert.equal(train.progress, 0); assert.ok(train.hold < 5);
    assert.ok(toggleHold(game, line.id, train.id)); assert.equal(train.hold, 0);
    advance(game, 1); assert.ok(train.progress > 0);
});

test('daily challenges repeat the same scenario and passenger randomness for a given date', () => {
    const a = createDailyGame('2026-12-27'), b = createDailyGame('2026-12-27'), tomorrow = createDailyGame('2026-12-28');
    assert.equal(a.dailyKey, '2026-12-27'); assert.equal(a.scenario, b.scenario);
    assert.notEqual(a.scenario, tomorrow.scenario);
    startGame(a); startGame(b); advance(a, 25); advance(b, 25);
    assert.deepEqual(a.stations.map(s => s.waiting), b.stations.map(s => s.waiting));
    assert.equal(a.delivered, b.delivered); assert.equal(a.budget, b.budget);
});

test('daily mode validates dates and cannot export a blueprint into the challenge', () => {
    assert.equal(localDay(new Date(2026, 11, 27)), '2026-12-27');
    assert.equal(createDailyGame('2026-02-30'), null); assert.equal(createDailyGame('bad'), null);
    assert.equal(exportPlan(createDailyGame('2026-12-27')), null);
});

test('station pressure identifies stranded and urgent riders and reacts to improvements', () => {
    const game = createGame(42);
    const initial = stationPressure(game, 'hill');
    assert.equal(initial.stranded, 1); assert.equal(initial.urgent, 0); assert.equal(initial.remaining, 65);
    game.elapsed = 52;
    assert.equal(stationPressure(game, 'hill').urgent, 1);
    assert.ok(upgradeShelter(game, 'hill'));
    assert.equal(stationPressure(game, 'hill').urgent, 0);
    assert.equal(stationPressure(game, 'hill').remaining, 28);
    assert.ok(addStop(game, 'green', 'hill')); assert.ok(addStop(game, 'green', 'central')); assert.ok(dispatchTrain(game, 'green'));
    assert.equal(stationPressure(game, 'hill').stranded, 0);
});

test('priority ranking identifies the station needing the most attention', () => {
    const game = createGame(42);
    assert.equal(networkPressure(game)[0].id, 'hill');
    addPassenger(game, 'market', 'garden'); game.elapsed = 60;
    const priority = networkPressure(game)[0];
    assert.equal(priority.id, 'market'); assert.equal(priority.urgent, 2); assert.equal(priority.stranded, 1);
});
