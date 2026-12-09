import { copy } from './language.js';
const workStates = {
  assigned: 'Assigned', in_progress: 'In progress', review: 'Awaiting completion review',
  completed: 'Completed', closed: 'Closed',
};

export function renderWorkOrder(ui, ticket, order, staff, currentUser, refresh) {
  const { E, field, action, rpc, query, db, table, fmt } = ui;
  const panel = E('details', null, 'card');
  const summary = E('summary', order ? workStates[order.state] || order.state : 'Assign work order');
  panel.append(summary);
  if (order) {
    const name = staff.find(member => member.user_id === order.assignee_id)?.full_name;
    panel.append(E('p', 'Assigned to ' + (name || 'Staff account')));
    const history = E('div');
    let loaded = false;
    panel.addEventListener('toggle', async () => {
      if (!panel.open || loaded) return;
      loaded = true;
      history.textContent = 'Loading work-order history…';
      try {
        const { data } = await query(db.from('hoa_service_work_order_history').select('action,note,occurred_at,actor_id')
          .eq('ticket_id', ticket.id).order('revision', { ascending: false }).limit(20));
        history.replaceChildren(table(['Action', 'Note', 'Staff', 'Date'], data.map(row => [row.action, row.note,
          staff.find(member => member.user_id === row.actor_id)?.full_name || 'Staff account', fmt(row.occurred_at)])));
      } catch (error) {
        history.textContent = error.message;
        loaded = false;
      }
    });
    panel.append(history);
  }
  if (ticket.status === 'closed') return panel;

  const canAssign = ['submitted', 'in_progress'].includes(ticket.status) && (!order || ['assigned', 'in_progress'].includes(order.state));
  const own = order?.assignee_id === currentUser;
  const next = !order ? [] : {
    assigned: own ? [['start', 'Start work']] : [],
    in_progress: own ? [['progress', 'Save progress'], ['submit', 'Submit for completion review']] : [],
    review: [['approve', 'Approve completion'], ['reject', 'Return for more work']],
    completed: [['close', 'Close work order']],
  }[order.state] || [];
  if (!canAssign && !next.length) return panel;

  const note = field('Work-order note', { tag: 'textarea', required: true, maxLength: 1500 });
  note.input.minLength = 5;
  const priority = field(copy("Priority"), { tag: 'select', options: ['low', 'normal', 'high', 'urgent'].map(value => [value, value]) });
  priority.input.value = ticket.priority || 'normal';
  const assignee = field('Assign to staff', { tag: 'select', required: true,
    options: [['', 'Choose a staff member'], ...staff.map(member => [member.user_id, member.full_name || 'Staff account'])] });
  assignee.input.value = order?.assignee_id || '';
  const controls = E('div', null, 'actions');
  const save = (operation, label) => action(label, async () => {
    if (!note.input.reportValidity() || (operation === 'assign' && !assignee.input.reportValidity())) return;
    await rpc('hoa_manage_service_work_order', { p_ticket: ticket.id, p_action: operation, p_expected: order?.revision || 0,
      p_note: note.input.value.trim(), p_assignee: operation === 'assign' ? assignee.input.value : null,
      p_priority: priority.input.value });
    await refresh();
  }, 'outline');
  panel.append(note.wrap, E('p','Residents can read this note in their service request.','muted'), priority.wrap);
  if (canAssign) {
    panel.append(assignee.wrap);
    controls.append(save('assign', order ? 'Reassign work order' : 'Assign work order'));
  }
  for (const [operation, label] of next) controls.append(save(operation, label));
  panel.append(controls);
  return panel;
}

export function renderElectionCertification(ui, tally, certificates, candidates, refresh) {
  const { E, field, action, rpc, table, fmt, isAdmin } = ui;
  const panel = E('details', null, 'card');
  panel.append(E('summary', 'Election certification'));
  const current = certificates.find(row => !row.withdrawn_at);
  for (const cert of certificates) {
    const card = E('div', null, 'community-block');
    card.append(E('strong', cert.withdrawn_at ? 'Withdrawn certification' : 'Recorded certification'),
      E('p', 'Approval ' + cert.approved_on + ' · ' + cert.approval_reference),
      table(['Office', 'Certified candidate', 'Reviewed votes'], cert.winners.map(winner => [winner.position, winner.name, winner.votes])));
    if (cert.withdrawn_at) card.append(E('p', 'Withdrawn ' + fmt(cert.withdrawn_at) + ' · ' + cert.withdrawal_reason));
    else if (isAdmin()) card.append(action('Withdraw certification', async () => {
      const reason = prompt('Enter the documented reason for withdrawing this certification.');
      if (!reason?.trim()) return;
      await rpc('hoa_withdraw_election_certification', { p_certification: cert.id, p_reason: reason.trim() });
      await refresh();
    }, 'danger'));
    panel.append(card);
  }
  if (!current && tally.status === 'reviewed' && isAdmin()) {
    const reference = field('Signed certification reference', { required: true, maxLength: 1000 });
    reference.input.minLength = 10;
    const approvedOn = field('Certification date', { type: 'date', required: true });
    const options = E('fieldset');
    options.append(E('legend', 'Candidates listed on the signed certification'));
    const checks = candidates.map(candidate => {
      const choice = field(candidate.position + ' · ' + candidate.full_name, { type: 'checkbox' });
      options.append(choice.wrap);
      return [candidate.id, choice.input];
    });
    panel.append(E('p', 'Record the signed HOA certification using the independently reviewed paper tally.'),
      reference.wrap, approvedOn.wrap, options,
      action('Record signed certification', async () => {
        if (!reference.input.reportValidity() || !approvedOn.input.reportValidity()) return;
        const winners = checks.filter(([, input]) => input.checked).map(([id]) => id);
        if (!winners.length) throw new Error('Select the certified candidates.');
        if (!window.confirm('Record this approval and the selected candidates from the signed certification?')) return;
        await rpc('hoa_record_election_certification', { p_tally: tally.id, p_winners: winners,
          p_approval_reference: reference.input.value.trim(), p_approved_on: approvedOn.input.value });
        await refresh();
      }));
  }
  if (!panel.querySelector('.community-block') && tally.status !== 'reviewed') {
    panel.append(E('p', 'Independent review is required before certification.', 'muted'));
  }
  return panel;
}
