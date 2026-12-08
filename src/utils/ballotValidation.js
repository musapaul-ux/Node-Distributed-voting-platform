'use strict';

/**
 * Pure ballot validation (no I/O) so it can be unit-tested.
 * positions:  [{_id, title, maxSelections, status}]
 * candidates: [{_id, position, status}]
 * selections: [{positionId, candidateIds: []}]
 * A ballot may abstain on individual positions but must contain >= 1 selection.
 * Error messages deliberately name positions, never voter choices.
 */
function validateSelections(positions, candidates, selections) {
  const errors = [];
  const flat = [];
  const posById = new Map(positions.filter((p) => p.status === 'active').map((p) => [String(p._id), p]));
  const candById = new Map(candidates.filter((c) => c.status === 'active').map((c) => [String(c._id), c]));
  const seenPositions = new Set();

  for (const sel of selections) {
    const pid = String(sel.positionId);
    const pos = posById.get(pid);
    if (!pos) { errors.push('Selection refers to a position that is not part of this election'); continue; }
    if (seenPositions.has(pid)) { errors.push(`Position "${pos.title}" appears more than once`); continue; }
    seenPositions.add(pid);

    const ids = sel.candidateIds.map(String);
    const unique = [...new Set(ids)];
    if (unique.length !== ids.length) errors.push(`Position "${pos.title}": the same candidate was selected twice`);
    if (unique.length > pos.maxSelections) {
      errors.push(`Position "${pos.title}": at most ${pos.maxSelections} selection(s) allowed`);
    }
    for (const cid of unique) {
      const cand = candById.get(cid);
      if (!cand || String(cand.position) !== pid) {
        errors.push(`Position "${pos.title}": a selected candidate is not valid for this position`);
      } else {
        flat.push({ position: pos._id, candidate: cand._id });
      }
    }
  }
  if (errors.length === 0 && flat.length === 0) errors.push('The ballot contains no selections');
  return { valid: errors.length === 0, errors, selections: errors.length === 0 ? flat : [] };
}

module.exports = { validateSelections };
