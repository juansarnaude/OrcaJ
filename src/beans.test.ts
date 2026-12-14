import test from 'node:test';
import assert from 'node:assert/strict';
import { injectionName, rankBean } from './beans';

const range = (line: number) => ({ start: { line, character: 0 }, end: { line, character: 5 } });

test('the injection point name follows the type', () => {
  assert.equal(injectionName('  private final CardGateway cardGateway;', 22), 'cardGateway');
  assert.equal(injectionName('  CardGateway gateway,', 2), 'gateway');
  assert.equal(injectionName('  private final List<CardGateway> all;', 22), undefined);
  assert.equal(injectionName('  return new CardGateway();', 13), undefined);
});

test('@Primary and a matching name come first, profiles and tests last', () => {
  const primary = '@Service\n@Primary\npublic class StripeGateway implements CardGateway {}\n';
  const plain = '@Service\npublic class AdyenGateway implements CardGateway {}\n';
  const profile = '@Service\n@Profile("sandbox")\npublic class FakeGateway implements CardGateway {}\n';
  const a = rankBean(primary, range(2), 'StripeGateway', '/p/src/main/StripeGateway.java');
  const b = rankBean(plain, range(1), 'AdyenGateway', '/p/src/main/AdyenGateway.java');
  const c = rankBean(profile, range(2), 'FakeGateway', '/p/src/main/FakeGateway.java');
  const d = rankBean(plain, range(1), 'AdyenGateway', 'C:\\p\\src\\test\\AdyenGateway.java');
  assert.deepEqual(a.badges, ['@Primary']);
  assert.ok(a.rank < b.rank && b.rank < c.rank && b.rank < d.rank);
  assert.deepEqual(c.badges, ['@Profile("sandbox")']);
  const named = rankBean(plain, range(1), 'AdyenGateway', '/p/src/main/AdyenGateway.java', 'adyenGateway');
  assert.ok(named.rank < a.rank);
  assert.equal(named.badges[0], 'name matches "adyenGateway"');
});

test('@Qualifier and a custom bean name count as names', () => {
  const text = '@Component("main")\n@Qualifier("legacy")\nclass X {}\n';
  assert.ok(rankBean(text, range(2), 'X', '/a.java', 'legacy').rank < rankBean(text, range(2), 'X', '/a.java').rank);
  assert.ok(rankBean(text, range(2), 'X', '/a.java', 'main').rank < rankBean(text, range(2), 'X', '/a.java').rank);
});
