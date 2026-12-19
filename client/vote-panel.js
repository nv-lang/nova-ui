// Vote panel for a group approval: one line per role with its vote state and За/Против actions.
//
// Pure rendering: no board, HTTP or decision logic. It draws what the server reports
// (votes, closed roles) and reports a click to the caller through onVote(role, vote).
// The panel is stateless, so call it again after the server state changes.
//
// votePanel({
//   roles,            [{id, label}] in display order, all open at once
//   votes,            {roleId: 'yes' | 'no'} answers accepted so far
//   closed,           [roleId] roles that never answered before the vote finished
//   labels,           optional texts, see defaults below
//   onVote             (roleId, vote) click handler; omit to render without actions
// }) returns a <div data-vote-panel> element.
// Throws TypeError on a duplicate role id or a role without a text label.

const defaults = {
  yes: 'За',
  no: 'Против',
  waiting: 'ожидает',
  closed: 'не голосовал'
};

export function votePanel({roles, votes, closed, labels, onVote} = {}) {
  if (!Array.isArray(roles)) throw new TypeError('votePanel({roles}): roles must be an array');
  if (new Set(roles.map(role => role?.id)).size !== roles.length) throw new TypeError('votePanel({roles}): duplicate role id');
  const answers = votes ?? {};
  const shut = closed ?? [];
  const text = {...defaults, ...labels};
  const panel = document.createElement('div');
  panel.dataset.votePanel = '';
  for (const role of roles) {
    const id = role?.id;
    if (typeof id !== 'string' || !id) throw new TypeError('votePanel({roles}): every role needs a string id');
    if (typeof role.label !== 'string' || !role.label.trim()) throw new TypeError('votePanel({roles}): role ' + id + ' needs a label');
    const line = document.createElement('div');
    line.dataset.role = id;
    const state = document.createElement('span');
    const answer = answers[id] === 'yes' || answers[id] === 'no' ? answers[id] : shut.includes(id) ? 'closed' : 'waiting';
    state.dataset.state = answer;
    state.textContent = role.label + ': ' + text[answer];
    line.append(state);
    if (onVote && answer === 'waiting') {
      for (const vote of ['yes', 'no']) {
        const el = document.createElement('button');
        el.type = 'button';
        el.dataset.vote = vote;
        el.textContent = text[vote];
        // The visible text is short, so the accessible name names the role being voted under.
        el.setAttribute('aria-label', role.label + ': ' + text[vote]);
        el.addEventListener('click', () => onVote(id, vote));
        line.append(el);
      }
    }
    panel.append(line);
  }
  return panel;
}
