import test from 'node:test';
import assert from 'node:assert/strict';
import { callerTargets, flattenSymbols } from './symbols';

const r = (line: number) => ({ start: { line, character: 2 }, end: { line, character: 8 } });

test('a symbol tree becomes an ordered flat list without locals', () => {
  const tree = [{ name: 'Order', kind: 5, range: r(0), selectionRange: r(0), children: [
    { name: 'total', kind: 6, detail: '() : BigDecimal', range: r(9), selectionRange: r(9), children: [{ name: 'sum', kind: 13, range: r(10), selectionRange: r(10) }] },
    { name: 'id', kind: 8, range: r(3), selectionRange: r(3) }
  ] }];
  const flat = flattenSymbols('file:///a/Order.java', tree);
  assert.deepEqual(flat.map((item) => `${item.label} ${item.symbol}`), ['class Order', 'field id', 'method total']);
  assert.equal(flat[1].packageName, 'Order');
});

test('flat SymbolInformation works and other files are dropped', () => {
  const flat = flattenSymbols('file:///a/A.java', [
    { name: 'A', kind: 5, location: { uri: 'file:///a/A.java', range: r(0) } },
    { name: 'm', kind: 6, containerName: 'A', location: { uri: 'file:///a/A.java', range: r(4) } },
    { name: 'x', kind: 6, location: { uri: 'file:///other.java', range: r(1) } }
  ]);
  assert.deepEqual(flat.map((item) => item.symbol), ['A', 'm']);
  assert.deepEqual(flattenSymbols('file:///a', null), []);
});

test('incoming calls become targets at the call site', () => {
  const targets = callerTargets([{ from: { name: 'pay', kind: 6, detail: 'PaymentService', uri: 'file:///p/Pay%20Service.java', range: r(5), selectionRange: r(5) }, fromRanges: [r(7)] }, { nope: true }]);
  assert.equal(targets.length, 1);
  assert.equal(targets[0].label, 'Pay Service.java');
  assert.equal(targets[0].range.start.line, 7);
  assert.deepEqual(callerTargets(undefined), []);
});
