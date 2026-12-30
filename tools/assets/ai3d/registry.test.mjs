import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyReviews, compareRecords } from './registry-checks.mjs'

const rows = () => [{id:'base', sha256:'a'}, {id:'output', sha256:'b', derivedFrom:'base'}]
const approve = ({id, sha256}) => ({
  id, sha256, author:'fixture', source:'fixture', license:'test', reviewer:'test',
  proof:'docs/ai3d/rights/test.md', proofSha256:'test',
  permissions:{publicGame:true, modify:true, redistributeSource:true}, status:'approved',
})
const hash = () => 'test'

test('未審不自動放行', () => {
  const records = rows()
  applyReviews(records, [], hash)
  assert.equal(records[0].review.status, 'review')
  assert.deepEqual(records[1].blockedBy, ['base'])
})
test('人工審核需全鏈相符', () => {
  const records = rows()
  applyReviews(records, records.map(approve), hash)
  assert.equal(records[1].review.status, 'approved')
  assert.throws(() => applyReviews(rows(), [approve(rows()[1])], hash), /依賴未審/)
})
test('過期、重複或無效的紀錄', () => {
  const d = approve(rows()[0])
  assert.throws(() => applyReviews(rows(), [d], () => 'new'), /證據內容/)
  assert.throws(() => applyReviews(rows(), [{...d,sha256:'new'}],hash), /雜湊過期/)
  assert.throws(() => applyReviews(rows(), [d,d],hash), /重複/)
  assert.throws(() => applyReviews(rows(), [{...d,proof:'../private.pdf'}],hash), /專案內/)
  assert.throws(() => applyReviews(rows(), [{...d,permissions:{publicGame:true}}],hash), /modify/)
})
test('循環與缺失來源', () => {
  assert.throws(() => applyReviews([rows()[1]], [],hash), /缺少來源/)
  const records=rows()
  records[0].dependsOn=['output']
  assert.throws(() => applyReviews(records, [],hash), /循環/)
})
test('相同、增、刪、改', () => {
  compareRecords(rows(),rows())
  assert.throws(() => compareRecords([],rows()),/新增/)
  assert.throws(() => compareRecords(rows(),[]),/移除/)
  assert.throws(() => compareRecords(rows(), [rows()[0],{...rows()[1],sha256:'x'}]),/變更/)
})
