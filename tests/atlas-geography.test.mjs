import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';

const file = path => new URL('../data/' + path, import.meta.url);
const read = path => JSON.parse(readFileSync(file(path), 'utf8'));
const rings = feature => feature.geometry.type === 'Polygon'
  ? [feature.geometry.coordinates] : feature.geometry.coordinates;

function containsPoint(ring, {lon, lat}) {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [x1, y1] = ring[i - 1], [x2, y2] = ring[i];
    if ((y1 > lat) !== (y2 > lat) && lon < x1 + (x2 - x1) * (lat - y1) / (y2 - y1)) inside = !inside;
  }
  return inside;
}

test('Japanese prefectures and world land retain shared boundaries within the first-load budget', () => {
  const japan = read('japan-prefectures.geojson');
  assert(statSync(file('japan-prefectures.geojson')).size < 200_000);
  assert.deepEqual(japan.features.map(f => +f.properties.code).sort((a,b) => a-b),
    Array.from({length:47}, (_,i) => i+1));
  assert.equal(new Set(japan.features.map(f => f.properties.name)).size, 47);
  const edges = new Map();
  for (const f of japan.features) {
    for (const polygon of rings(f)) for (const ring of polygon) {
      assert.deepEqual(ring[0], ring.at(-1));
      for (let i = 1; i < ring.length; i++) {
        const key = [ring[i - 1].join(','), ring[i].join(',')].sort().join(':');
        if (!edges.has(key)) edges.set(key, new Set());
        edges.get(key).add(f.properties.code);
      }
    }
  }
  // Exact coexistence of edges in neighbouring prefectures protects against
  // accidentally simplifying each prefecture independently and introducing seams.
  assert([...edges.values()].filter(owners => owners.size === 2).length > 1500);
  const world = read('world-racecourses.geojson');
  assert(statSync(file('world-racecourses.geojson')).size < 150_000);
  assert(world.features.length >= 170);
  assert(!world.features.some(f => f.properties.name === 'Antarctica'));
});

test('each overseas result joins one sourced venue on the land in its regional map', () => {
  const {courses} = read('overseas-racecourses.json');
  const overseas = read('analytics/racecourses.json').table.filter(c => c.jurisdiction === 'Overseas');
  assert.equal(courses.length,17);
  assert.deepEqual(courses.map(c=>c.name).sort(),overseas.map(c=>c.label).sort());
  const layers = new Map();
  for (const course of courses) {
    assert.equal(new URL(course.source_url).protocol, 'https:');
    if (!layers.has(course.region)) layers.set(course.region, read('atlas-regions/'+course.region+'.geojson'));
    const {features, bbox} = layers.get(course.region);
    assert(course.lon >= bbox[0] && course.lon <= bbox[2] && course.lat >= bbox[1] && course.lat <= bbox[3]);
    assert(features.some(f => rings(f).some(([outer, ...holes]) =>
      containsPoint(outer, course) && !holes.some(h => containsPoint(h, course)))), course.name);
  }
  assert.equal(layers.size,6);
  assert.equal(courses.filter(c => c.region === 'australia').length,8);
});
