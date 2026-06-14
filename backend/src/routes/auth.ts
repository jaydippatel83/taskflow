import { Router } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { pool } from '../db/pool';
import { signToken } from '../middleware/auth';

const router = Router();

const SignupSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(100),
  password: z.string().min(8),
});

router.post('/signup', async (req, res) => {
  const parsed = SignupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'ValidationError', details: parsed.error.flatten() });
  }
  const { email, name, password } = parsed.data;

  const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
  if (existing.rowCount! > 0) {
    return res.status(409).json({ error: 'User already exists' });
  }

  const hash = await bcrypt.hash(password, 10);
  const result = await pool.query(
    'INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, name',
    [email, name, hash]
  );
  const user = result.rows[0];
  return res.status(201).json({ user, token: signToken(user.id) });
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

router.post('/login', async (req, res) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'ValidationError' });

  const result = await pool.query('SELECT id, email, name, password_hash FROM users WHERE email = $1', [parsed.data.email]);
  if (result.rowCount === 0) return res.status(401).json({ error: 'Invalid credentials' });

  const user = result.rows[0];
  const valid = await bcrypt.compare(parsed.data.password, user.password_hash);
  if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

  return res.json({
    user: { id: user.id, email: user.email, name: user.name },
    token: signToken(user.id),
  });
});

export default router;