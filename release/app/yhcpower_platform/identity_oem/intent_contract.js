// Same admission boundary for the desktop and the embedded product workspace.
// Matching a directive can request interpretation, never authorize execution.
export function intentBoundary(contract, text, source) {
  const compact = text.replace(/\s/g, '');
  const matches = key => new RegExp(contract.guards[key], 'u').test(compact);
  const knowledge = matches('knowledge') && !matches('notKnowledge');
  const discussion = matches('reported') || matches('question');
  const clauses = text.split(/[，,。；;！!、\n]+/u).map(x=>x.replace(/\s/g,'')).filter(Boolean);
  const clauseMatches = (key,value)=>new RegExp(contract.guards[key],'u').test(value);
  const excludeCurrent = clauses.some(c=>clauseMatches('excludeCurrent',c));
  const excludeNew = clauses.some(c=>clauseMatches('excludeNew',c));
  const independent = clauses.some(c=>!clauseMatches('excludeNew',c)&&clauseMatches('separate',c));
  const current = clauses.some(c=>!clauseMatches('excludeCurrent',c)&&clauseMatches('current',c));
  const conflict = (current && (independent || excludeCurrent)) || independent && excludeNew;
  const target = conflict ? 'UNKNOWN' : independent ? 'NEW' : current ? 'CURRENT' : 'NONE';
  const refused = conflict || clauses.some(c=>{
    if(independent && clauseMatches('excludeCurrent',c))return false;
    if(current && clauseMatches('excludeNew',c))return false;
    return clauseMatches('refusal',c);
  });
  const exportOnly = !knowledge && !discussion && matches('exportOnly') && !matches('denyExport');
  const readOnly = knowledge || discussion || (refused && !exportOnly);
  // WEB can explain where to continue without sending an explicit request to a model.
  // Never use a handoff to authorize an operation or infer a project/meter scope.
  const handoff = source === 'WEB' && !readOnly && clauses.some(c =>
    ['projectDirective','proposalDirective','planDirective'].some(k =>
      contract.guards[k] && clauseMatches(k,c)));
  const goal = knowledge ? 'KNOWLEDGE' : readOnly ? 'READ_ONLY' : exportOnly ? 'EXPORT_INPUTS'
    : handoff || ((independent || matches('measured')) && matches('newProposal')) ? 'PROPOSAL' : matches('create') ? 'CREATE' : 'UNRESOLVED';
  const allowed = contract.capabilities[source].filter(action => {
    if (knowledge) return action === 'KNOWLEDGE';
    if (readOnly) return ['CHAT', 'READ_ONLY', 'KNOWLEDGE'].includes(action);
    return goal === 'UNRESOLVED' || action === goal;
  });
  return {version:contract.version, source, goal, allowed, readOnly, knowledge, exportOnly,
    target, excludeCurrent, excludeNew, refused, reported: matches('reported'), measuredOnly:matches('measured'),
    interpret: goal === 'UNRESOLVED' && matches('directive') && matches('operation')};
}
