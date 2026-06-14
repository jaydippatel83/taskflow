import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool';
import { requireAuth, AuthRequest } from '../middleware/auth';

const router = Router();
router.use(requireAuth);

// POST /api/lists/:listId/cards
router.post('/lists/:listId/cards', async (req: AuthRequest, res) => {
  const schema = z.object({ title: z.string().min(1).max(255) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'ValidationError' });

  // Get next position
  const pos = await pool.query(
    'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM cards WHERE list_id = $1',
    [req.params.listId]
  );
  const result = await pool.query(
    'INSERT INTO cards (list_id, title, position) VALUES ($1, $2, $3) RETURNING *',
    [req.params.listId, parsed.data.title, pos.rows[0].next]
  );
  res.status(201).json(result.rows[0]);
});

// PATCH /api/cards/:id/move — the interesting endpoint
router.patch('/cards/:id/move', async (req: AuthRequest, res) => {
  const schema = z.object({
    toListId: z.string().uuid(),
    toPosition: z.number().int().min(0),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'ValidationError' });

  const { toListId, toPosition } = parsed.data;
  const cardId = req.params.id;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Verify the user owns the destination's board (defense in depth)
    const access = await client.query(
      `SELECT b.id FROM boards b
       JOIN lists l ON l.board_id = b.id
       WHERE l.id = $1 AND b.user_id = $2`,
      [toListId, req.userId]
    );
    if (access.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Forbidden' });
    }

    // Lock destination list's cards to prevent race conditions
    await client.query('SELECT id FROM cards WHERE list_id = $1 FOR UPDATE', [toListId]);

    // Shift positions of cards at or after the destination
    await client.query(
      'UPDATE cards SET position = position + 1 WHERE list_id = $1 AND position >= $2',
      [toListId, toPosition]
    );

    // Move the card
    const moved = await client.query(
      `UPDATE cards SET list_id = $1, position = $2, updated_at = NOW()
       WHERE id = $3 RETURNING *`,
      [toListId, toPosition, cardId]
    );

    await client.query('COMMIT');
    res.json(moved.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

export default router;