import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ilikeOrValue } from './products-query';

test('ilikeOrValue: 괄호·쉼표는 그대로 두고 큰따옴표로 감싼다', () => {
  assert.equal(ilikeOrValue(' 왕교자(1.05kg), 2개 '), '"*왕교자(1.05kg), 2개*"');
});

test('ilikeOrValue: LIKE 와일드카드·역슬래시·따옴표는 리터럴로', () => {
  // % → \% (LIKE) → \\% (따옴표 안), " → \"
  assert.equal(ilikeOrValue('50%_할인"'), String.raw`"*50\\%\\_할인\"*"`);
});

test('ilikeOrValue: 빈 검색어는 null', () => {
  assert.equal(ilikeOrValue('   '), null);
});
