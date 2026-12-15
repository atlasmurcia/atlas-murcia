const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('modules/agenda.html', 'utf8');
const entities = source.match(/const accountingEntities=\[[^\]]+\];/);
assert.ok(entities, 'Lista de sociedades disponible');
const start = source.indexOf('function expenseForm(');
const end = source.indexOf('\n', start);
assert.ok(start > 0 && end > start);
const form = source.slice(start, end);

function harness(expenses = []) {
  const nodes = new Map(), writes = [];
  const content = {
    set innerHTML(html) {
      nodes.clear();
      for (const match of html.matchAll(/<select id="([^"]+)">([\s\S]*?)<\/select>/g)) {
        const first = match[2].match(/<option(?: value="([^"]*)")?>([^<]*)<\/option>/);
        nodes.set('#' + match[1], {value: first ? (first[1] ?? first[2]) : ''});
      }
      for (const match of html.matchAll(/<input id="([^"]+)"[^>]*?(?: value="([^"]*)")?[^>]*>/g)) {
        nodes.set('#' + match[1], {value: match[2] || ''});
      }
    },
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, {value: ''});
      return nodes.get(selector);
    }
  };
  const ctx = {
    content, data: {expenses, suppliers: [], orders: [], equipment: []},
    esc: String, money: String, today: () => '2026-12-15',
    fileData: async () => null, load: async () => {}, render() {}, alert() {},
    request: async (action, payload) => writes.push({action, payload})
  };
  vm.createContext(ctx);
  vm.runInContext(entities[0] + '\n' + form, ctx);
  return {ctx, content, writes, open: id => ctx.expenseForm(id)};
}

(async () => {
  const h = harness();
  h.open('');
  assert.equal(h.content.querySelector('#opeEntity').value, '', 'Un alta nueva no se atribuye automáticamente');
  for (const entity of ['FisioSport Premium', 'FisioSport Murcia']) {
    h.open('');
    h.content.querySelector('#opeEntity').value = entity;
    h.content.querySelector('#opeDescription').value = 'Documento sintético';
    h.content.querySelector('#opeTotal').value = '121';
    h.content.querySelector('#opeTax').value = '21';
    await h.content.querySelector('#opeSave').onclick();
    const saved = h.writes.at(-1);
    assert.equal(saved.action, 'operations:saveExpense');
    assert.equal(saved.payload.accountingEntity, entity);
    assert.equal(saved.payload.accountingEntityStatus, 'confirmed');
  }
  for (const entity of ['FisioSport Premium', 'FisioSport Murcia']) {
    const existing = harness([{id: 'test', accounting_entity: entity, status: 'draft'}]);
    existing.open('test');
    assert.equal(existing.content.querySelector('#opeEntity').value, entity, 'Editar conserva la sociedad');
  }
  h.open('');
  h.content.querySelector('#opeDescription').value = 'Documento sin sociedad';
  h.content.querySelector('#opeTotal').value = '121';
  h.content.querySelector('#opeTax').value = '21';
  await h.content.querySelector('#opeSave').onclick();
  assert.equal(h.writes.at(-1).payload.accountingEntity, null);
  assert.equal(h.writes.at(-1).payload.accountingEntityStatus, 'review');
  assert.match(source, /opEntityFilter[\s\S]*?accountingEntities\.map/);
  console.log('Sociedades contables: altas, edición y revisión separadas, con datos sintéticos.');
})().catch(error => { console.error(error); process.exitCode = 1; });
