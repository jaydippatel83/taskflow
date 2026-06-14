import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool';
import { requireAuth, AuthRequest } from '../middleware/auth';

const router = Router();
router.use(requireAuth);

// GET /api/boards — list user's boards
router.get('/', async (req: AuthRequest, res) => {
  const result = await pool.query(
    'SELECT id, name, created_at FROM boards WHERE user_id = $1 ORDER BY created_at DESC',
    [req.userId]
  );
  res.json(result.rows);
});

// POST /api/boards — create a board with default lists
router.post('/', async (req: AuthRequest, res) => {
  const schema = z.object({ name: z.string().min(1).max(100) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'ValidationError' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const board = await client.query(
      'INSERT INTO boards (user_id, name) VALUES ($1, $2) RETURNING *',
      [req.userId, parsed.data.name]
    );
    // Default lists
    const lists = ['To Do', 'In Progress', 'Done'];
    for (let i = 0; i < lists.length; i++) {
      await client.query(
        'INSERT INTO lists (board_id, name, position) VALUES ($1, $2, $3)',
        [board.rows[0].id, lists[i], i]
      );
    }
    await client.query('COMMIT');
    res.status(201).json(board.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// GET /api/boards/:id — full board with lists and cards
router.get('/:id', async (req: AuthRequest, res) => {
  const boardId = req.params.id;
  const boardResult = await pool.query(
    'SELECT * FROM boards WHERE id = $1 AND user_id = $2',
    [boardId, req.userId]
  );
  if (boardResult.rowCount === 0) return res.status(404).json({ error: 'Not found' });

  const lists = await pool.query(
    'SELECT * FROM lists WHERE board_id = $1 ORDER BY position',
    [boardId]
  );
  const cards = await pool.query(
    `SELECT c.* FROM cards c
     JOIN lists l ON l.id = c.list_id
     WHERE l.board_id = $1
     ORDER BY c.position`,
    [boardId]
  );

  const board = boardResult.rows[0];
  board.lists = lists.rows.map((list: any) => ({
    ...list,
    cards: cards.rows.filter((c: any) => c.list_id === list.id),
  }));
  res.json(board);
});

export default router;