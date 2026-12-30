import assert from 'node:assert/strict'

export function compareRecords(before, after) {
  const old = new Map(before.map(r => [r.id, JSON.stringify(r)]))
  const changes = []
  for (const row of after) {
    if (!old.has(row.id)) changes.push('新增 ' + row.id)
    else if (old.get(row.id) !== JSON.stringify(row)) changes.push('變更 ' + row.id)
    old.delete(row.id)
  }
  for (const id of old.keys()) changes.push('移除 ' + id)
  assert.ok(!changes.length, '版本差異 ' + changes.length + '\n' + changes.slice(0, 12).join('\n'))
}

// 人工紀錄逐一綁定資產與版本內容。缺漏、基底未審和循環依賴均不能讓衍生檔自動取得核准。
export function applyReviews(records, decisions, sha) {
  const rows = new Map(records.map(r => [r.id, r]))
  assert.equal(rows.size, records.length, '重複素材 id')
  for (const d of decisions) {
    const row = rows.get(d.id)
    assert.ok(row && !row.review, '未知或重複審核 ' + d.id)
    assert.equal(row.sha256, d.sha256, '審核雜湊過期 ' + d.id)
    for (const field of ['author', 'source', 'license', 'reviewer', 'proof']) {
      assert.ok(typeof d[field] === 'string' && d[field].trim(), d.id + ' 缺少 ' + field)
    }
    assert.ok(/^docs\/ai3d\/rights\/[a-zA-Z0-9_/-]+\.(md|txt|pdf|json)$/.test(d.proof), '僅接受專案內的授權證據')
    assert.equal(sha(d.proof), d.proofSha256, '證據內容已變更 ' + d.id)
    assert.ok(['review', 'approved', 'rejected'].includes(d.status), '未知審核狀態')
    if (d.status === 'approved') {
      for (const scope of ['publicGame', 'modify', 'redistributeSource']) {
        assert.equal(d.permissions?.[scope], true, d.id + ' 缺少 ' + scope)
      }
    }
    row.review = d
  }
  const visiting = new Set(), done = new Set()
  function visit(row) {
    if (done.has(row.id)) return row.review.status
    assert.ok(!visiting.has(row.id), '循環依賴 ' + row.id)
    visiting.add(row.id)
    const deps = [...(row.dependsOn ?? []), ...(row.derivedFrom ? [row.derivedFrom] : [])]
    const blocked = deps.filter(id => {
      assert.ok(rows.has(id), '缺少來源 ' + id)
      return visit(rows.get(id)) !== 'approved'
    })
    row.review ??= { status: 'review', author: null, source: null, license: null, proof: null }
    if (blocked.length) {
      row.blockedBy = blocked
      assert.notEqual(row.review.status, 'approved', '依賴未審 ' + row.id)
    }
    visiting.delete(row.id)
    done.add(row.id)
    return row.review.status
  }
  records.forEach(visit)
}
