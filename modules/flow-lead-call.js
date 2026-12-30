// The embedded FlowAtlas lead window refreshes its WhatsApp context every five seconds.
// Keep the call control in the Murcia shell, scoped to the lead currently being viewed.
(function (root) {
  const clinic = '0b741520-b7dc-48a2-9f79-3ef6b74258d4';
  const dateTime = new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const localTime = value => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date(value));
    const fields = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return fields.year + '-' + fields.month + '-' + fields.day + 'T' + fields.hour + ':' + fields.minute;
  };

  root.atlasCreateLeadCallControl = function (db, getContext, onSaved) {
    const panel = document.createElement('div');
    panel.id = 'atlasLeadCall';
    panel.hidden = true;
    panel.innerHTML = `
      <style>
        #atlasLeadCall {position:fixed;right:14px;top:14px;z-index:9100;font:14px system-ui;color:#17313d}
        #atlasLeadCall button {border:0;border-radius:10px;padding:10px 14px;background:#08789c;color:white;font:inherit;font-weight:650;cursor:pointer}
        #atlasLeadCall button:disabled {opacity:.55;cursor:default}
        #atlasLeadCall .launch {display:grid;gap:3px;box-shadow:0 3px 14px #14374733}
        #atlasLeadCall .launch span {font-size:12px;font-weight:500;max-width:215px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        #atlasLeadCall dialog {box-sizing:border-box;color:inherit;border:0;border-radius:18px;padding:22px;width:min(430px,94vw);max-height:90dvh;box-shadow:0 10px 40px #17313d40}
        #atlasLeadCall dialog::backdrop {background:#17313d66}
        #atlasLeadCall h2 {font-size:20px;margin:0 0 8px}
        #atlasLeadCall p {margin:8px 0 14px;overflow-wrap:anywhere}
        #atlasLeadCall label {display:block;margin:14px 0;font-weight:600}
        #atlasLeadCall input,#atlasLeadCall textarea {box-sizing:border-box;display:block;width:100%;margin-top:6px;border:1px solid #bdcfd6;border-radius:9px;padding:10px;font:inherit;font-weight:400;color:inherit}
        #atlasLeadCall textarea {resize:vertical;min-height:70px}
        #atlasLeadCall .actions {display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap}
        #atlasLeadCall .cancel {background:#edf4f7;color:#17313d}
        #atlasLeadCall [role=alert] {color:#b02010}
        @media(max-width:600px){#atlasLeadCall {top:auto;bottom:64px;right:8px}}
      </style>
      <button class="launch" type="button">Reprogramar llamada<span></span></button>
      <dialog aria-labelledby="atlasLeadCallTitle">
        <form>
          <h2 id="atlasLeadCallTitle">Reprogramar llamada</h2>
          <p class="contact"></p>
          <p class="current" role="status"></p>
          <label>Fecha y hora de Murcia<input type="datetime-local" required step="60"></label>
          <label>Observaciones<textarea maxlength="2000" rows="3" placeholder="Opcional"></textarea></label>
          <p role="alert"></p>
          <div class="actions">
            <button type="button" class="cancel">Cancelar</button>
            <button type="submit" disabled>Guardar y avisar a recepción</button>
          </div>
        </form>
      </dialog>`;
    document.body.append(panel);
    const find = selector => panel.querySelector(selector);
    const launch = find('.launch'), dialog = find('dialog'), form = find('form');
    const due = find('input'), note = find('textarea'), save = find('[type=submit]');
    const cancel = find('.cancel'), error = find('[role=alert]'), current = find('.current');
    let active = null, pending = null, busy = false, lease;
    const valid = () => active && getContext() === active.context && active.frame.classList.contains('on');
    function clear() {
      clearTimeout(lease);
      active = null;
      pending = null;
      panel.hidden = true;
      if (dialog.open) dialog.close();
      form.reset();
    }
    function observe(frame, data) {
      const context = getContext(), lead = data?.lead, pause = lead?.metadata?.whatsapp_pause;
      const allowed = context?.ownerAccess || context?.managementAccess || context?.role === 'reception'
        || (context?.permissions?.patients_write && context?.permissions?.agenda_write);
      if (!allowed || context.clinicId !== clinic || lead?.clinic_id !== clinic ||
          context.organizationId !== lead.organization_id || !frame.classList.contains('on') ||
          !pause || pause.reviewed_at || lead.metadata.no_contact || lead.status === 'duplicate' ||
          data.ambiguous || !data.conversation || data.conversation.blocked) return clear();
      if (!valid() || active.id !== lead.id) {
        clear();
        const name = [lead.first_name, lead.last_name].filter(Boolean).join(' ');
        active = {id:lead.id, frame, context, name, phone:lead.phone};
        find('.launch span').textContent = name;
        panel.hidden = false;
      }
      clearTimeout(lease);
      lease = setTimeout(() => { if (!dialog.open) clear(); }, 12000);
    }
    root.addEventListener('atlas:capture-visibility', event => { if (!event.detail.active) clear(); });
    launch.onclick = async () => {
      if (!valid()) return clear();
      const selected = active;
      pending = null;
      form.reset();
      error.textContent = '';
      save.disabled = true;
      due.min = localTime(Date.now()+60000);
      find('.contact').textContent = selected.name + ' · ' + selected.phone;
      current.textContent = 'Comprobando llamadas pendientes…';
      dialog.showModal();
      try {
        const result = await db.from('atlas_internal_tasks').select('id,due_at,notes,updated_at')
          .eq('organization_id',selected.context.organizationId).eq('clinic_id',clinic)
          .eq('lead_id',selected.id).eq('task_type','llamada').eq('area','recepcion')
          .in('status',['pending','in_progress','snoozed']).maybeSingle();
        if (selected !== active || !dialog.open) return;
        if (result.error) throw result.error;
        pending = result.data;
        if (pending?.due_at) due.value = localTime(pending.due_at);
        note.value = pending?.notes || '';
        current.textContent = pending?.due_at
          ? 'Llamada actual · ' + dateTime.format(new Date(pending.due_at))
          : 'Se creará una tarea para recepción.';
        save.disabled = false;
      } catch {
        if (selected === active) {
          current.textContent = '';
          error.textContent = 'No se pudo consultar la llamada. Cierra y vuelve a intentarlo.';
        }
      }
    };
    cancel.onclick = () => dialog.close();
    dialog.oncancel = event => { if (busy) event.preventDefault(); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy || save.disabled) return;
      if (!valid()) return clear();
      const selected = active;
      busy = true;
      save.disabled = cancel.disabled = true;
      error.textContent = '';
      try {
        const result = await db.rpc('atlas_reschedule_lead_call', {
          p_lead_id:selected.id, p_local_time:due.value, p_note:note.value.trim(),
          p_task_id:pending?.id || null, p_task_version:pending?.updated_at || null
        });
        if (result.error) throw result.error;
        if (!result.data?.id || !result.data.due_at) throw new Error('No se pudo comprobar el guardado.');
        onSaved();
        if (selected !== active) return;
        current.textContent = 'Aviso guardado en Tareas de recepción · ' + dateTime.format(new Date(result.data.due_at));
        save.hidden = due.parentElement.hidden = note.parentElement.hidden = true;
        cancel.textContent = 'Cerrar';
      } catch (err) {
        if (selected === active) {
          error.textContent = err.message || 'No se pudo guardar la llamada.';
          save.disabled = false;
        }
      } finally {
        busy = cancel.disabled = false;
      }
    };
    dialog.onclose = () => {
      if (dialog.open) return;
      save.hidden = due.parentElement.hidden = note.parentElement.hidden = false;
      cancel.textContent = 'Cancelar';
      if (active && !valid()) clear();
    };
    return {observe, clear};
  };
})(window);
