const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const agenda = fs.readFileSync(path.join(root, 'modules/agenda.html'), 'utf8');
const shell = fs.readFileSync(path.join(root, 'atlas.html'), 'utf8');
for (const html of [agenda, shell]) {
  for (const [, attributes, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/\bsrc\s*=|application\/json|application\/ld\+json/.test(attributes)) new vm.Script(code);
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'Europe/Madrid' });
    const alerts = [];
    page.on('dialog', async dialog => {
      if (dialog.type() === 'alert') alerts.push(dialog.message());
      await dialog.accept();
    });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const file = path.resolve(root, '.' + url.pathname);
      if (url.origin === 'http://atlas.test' && file.startsWith(root + '/') && fs.existsSync(file)) {
        return route.fulfill({ path: file });
      }
      return route.abort();
    });
    await page.goto('http://atlas.test/modules/agenda.html');

    await page.evaluate(() => {
      const date = '2027-02-01';
      const professional = qualifiedProfessionals('iMoove').find(name =>
        (schedules[name]?.[2] || []).some(([start, end]) => start <= 660 && end >= 705));
      const otherProfessional = professionals.find(name => name !== professional);
      if (!professional) throw new Error('No synthetic professional is available on Tuesday');
      patientMaster.splice(0, patientMaster.length,
        { name: 'Paciente de prueba', code: 'TEST-1', remoteId: 'test-1' },
        { name: 'Paciente de contraste', code: 'TEST-2', remoteId: 'test-2' });
      const original = {
        id: 'original', centralId: 'central-original', centralUpdatedAt: 'test-version',
        patient: 'Paciente de prueba', patientCode: 'TEST-1', date, time: '10:00', endTime: '10:45', duration: 45,
        services: ['iMoove'], therapy: 'iMoove', professional, therapists: { iMoove: professional },
        resources: [professional, 'iMoove'], resource: professional,
        professional_minutes: 15, history: [], status: 'Cancelada'
      };
      const other = {
        ...original, id: 'other', centralId: 'central-other', patient: 'Paciente de contraste', patientCode: 'TEST-2',
        time: '10:15', endTime: '10:45', duration: 30, professional_minutes: 30,
        services: ['Fisioterapia'], therapy: 'Fisioterapia', therapists: { Fisioterapia: professional },
        resources: [professional], status: 'Pendiente'
      };
      window.original = original;
      window.other = other;
      window.otherProfessional = otherProfessional;
      window.setSyntheticAgenda = rows => {
        appointments = [{ ...original }, ...rows];
        agendaBlocks = [];
        currentDate = date;
        document.getElementById('statusFilter').value = '';
        render();
      };
      window.operations = [];
      window.atlasRestoreAppointmentCentral = async (id, override, version) => {
        window.operations.push({ type: 'restore', id, override, version });
        const row = appointments.find(a => a.id === id);
        row.status = 'Pendiente';
        return row;
      };
      window.atlasRescheduleCancelledAppointmentCentral = async candidate => {
        window.operations.push({ type: 'reschedule', candidate });
        const row = { ...candidate, id: 'replacement' };
        appointments.push(row);
        return row;
      };
      window.atlasPersistAppointmentCentral = async () => { throw new Error('Unexpected second write'); };
      window.atlasLoadAppointmentDate = async () => {};
      window.openSyntheticReschedule = () => window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'atlasAlicante:show-patient', patient: patientMaster[0], appointmentId: original.id,
          date, appointmentAction: 'reschedule' }
      }));
    });

    await page.evaluate(() => {
      const patient = { ...other, time: '10:10', patientCode: original.patientCode,
        professional: otherProfessional, therapists: {}, resources: [otherProfessional] };
      const equipment = { ...patient, patientCode: other.patientCode, resources: ['iMoove'] };
      const cases = [
        ['professional at boundary', other, false],
        ['professional in the reserved slot', { ...other, time: '10:14' }, true],
        ['same patient', patient, true],
        ['same equipment', equipment, true],
        ['cancelled and deleted bookings ignored', { ...equipment, status: 'cancelled' }, false],
        ['deleted booking ignored', { ...equipment, deleted_at: '2027-02-01T09:00:00Z' }, false],
        ['pending cancellation still holds a confirmed slot', {
          ...equipment, cancellationRequest: { status: 'pending' }
        }, true],
        ['a different day', { ...equipment, date: '2027-02-02' }, false],
        ['active historical booking', { ...equipment, historico: true }, true],
        ['same room', { ...equipment, resources: ['Sala de prueba'] }, true, {
          ...original, resources: ['Sala de prueba']
        }]
      ];
      for (const [label, candidate, blocks, source = original] of cases) {
        setSyntheticAgenda([candidate]);
        if (validateCancelledAppointmentSlot(source) === blocks) throw new Error(label);
      }
    });
    alerts.length = 0;

    await page.evaluate(() => { setSyntheticAgenda([other]); openSyntheticReschedule(); });
    await page.locator('#modalBack.open').waitFor();
    assert.equal(await page.inputValue('#mTime'), '10:00');
    await page.click('#saveBtn');
    await page.locator('#modalBack.open').waitFor({ state: 'hidden' });
    assert.deepEqual(await page.evaluate(() => operations), [
      { type: 'restore', id: 'original', override: false, version: 'test-version' }
    ]);
    const restored = await page.evaluate(() => appointments.find(row => row.id === 'original'));
    const original = await page.evaluate(() => window.original);
    assert.deepEqual(restored, { ...original, status: 'Pendiente' });
    assert.match(await page.locator('#cal [data-id="original"]').first().innerText(), /10:00 · 45m/);

    await page.evaluate(() => { setSyntheticAgenda([{ ...other, time: '10:05' }]); openSyntheticReschedule(); });
    await page.locator('#modalBack.open').waitFor();
    await page.click('#saveBtn');
    assert.match(alerts.at(-1), /coincide con Paciente de contraste/);
    assert.equal(await page.evaluate(() => operations.length), 1);

    await page.evaluate(() => {
      setSyntheticAgenda([{ ...other, time: '10:05', status: 'Cancelada' }]);
    });
    await page.click('#cancelModal');
    await page.click('#cancelledBtn');
    await page.locator('button[data-restore-cancelled="original"]').click();
    assert.match(alerts.at(-1), /restablecida correctamente/);
    assert.equal(await page.evaluate(() => operations.length), 2);
    await page.locator('#closeCancelledBtn').click();
    await page.evaluate(() => { setSyntheticAgenda([]); openSyntheticReschedule(); });
    await page.locator('#modalBack.open').waitFor();
    await page.fill('#mDate', '2027-02-02');
    await page.fill('#mTime', '11:00');
    await page.click('#saveBtn');
    await page.locator('#modalBack.open').waitFor({ state: 'hidden' });
    const moved = await page.evaluate(() => operations.at(-1));
    assert.deepEqual(moved, {
      type: 'reschedule',
      candidate: { ...original, status: 'Pendiente', date: '2027-02-02', time: '11:00', endTime: '11:45' }
    });
    assert.equal(await page.evaluate(() => appointments.find(row => row.id === 'original').status), 'Cancelada');
    console.log('Reserva original, cita pendiente en la agenda, conflictos reales y botón Restablecer comprobados en Chromium.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
