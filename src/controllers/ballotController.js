'use strict';
const { asyncHandler } = require('../utils/errors');
const ballotService = require('../services/ballotService');

exports.submit = asyncHandler(async (req, res) => {
  const result = await ballotService.submitBallot({
    electionId: req.params.id,
    voter: { id: req.user.id, role: req.user.role }, // identity comes from the token, never the body
    selections: req.valid.selections,
    correlationId: req.correlationId,
  });
  res.status(201).json({ success: true, data: result });
});
