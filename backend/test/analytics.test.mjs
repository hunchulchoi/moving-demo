import assert from 'node:assert/strict';
import test from 'node:test';
import { analyticsCsv } from '../src/analytics.mjs';

test('escapes CSV cells that spreadsheet software could interpret as formulas', () => {
  const csv = analyticsCsv({ intakes: 1, bookings: 0, completed: 0, cancelled: 0, confirmedEstimateAmountKrw: 0, byMoveType: [], byOriginRegion: [{ originRegion: '=HYPERLINK("https://example.test")', intakes: 1 }] });
  assert.match(csv, /"지역:'=HYPERLINK\(""https:\/\/example\.test""\)",1/);
});
