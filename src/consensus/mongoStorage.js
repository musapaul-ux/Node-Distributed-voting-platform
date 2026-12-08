'use strict';
const { RaftState, RaftLog } = require('../models');

/** Durable Raft storage in this node's own logical MongoDB database. */
module.exports = {
  async load() {
    const st = await RaftState.findById('state').lean();
    const rows = await RaftLog.find().sort({ index: 1 }).lean();
    rows.forEach((r, i) => { if (r.index !== i + 1) throw new Error(`Raft log is not contiguous at position ${i + 1}; refusing to start`); });
    return {
      term: st ? st.term : 0, votedFor: st ? st.votedFor : null, lastApplied: st ? st.lastApplied : 0,
      log: rows.map((r) => ({ index: r.index, term: r.term, command: r.command })),
    };
  },
  saveHardState: ({ term, votedFor }) => RaftState.updateOne({ _id: 'state' }, { $set: { term, votedFor } }, { upsert: true }),
  saveLastApplied: (i) => RaftState.updateOne({ _id: 'state' }, { $set: { lastApplied: i } }, { upsert: true }),
  appendEntries: (entries) => RaftLog.insertMany(entries.map((e) => ({ index: e.index, term: e.term, command: e.command })), { ordered: true }),
  truncateFrom: (index) => RaftLog.deleteMany({ index: { $gte: index } }),
};
