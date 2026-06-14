import { Pool } from 'pg';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://taskflow:taskflow@localhost:5432/taskflow',
  max: 10,
});