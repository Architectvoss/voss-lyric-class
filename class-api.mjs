// Voss Lyrics Class: payment and lesson lock. No keys are written in this file.
import pg from 'pg';
import { S3Client, ListObjectsV2Command, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const SITE = 'https://architectvoss.github.io';
const PAGE = SITE + '/voss-lyric-class/join.html';
const PRICE = 5000; // GHS 50, in pesewas
const BUCKET = 'lessons';

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
const s3 = new S3Client({ forcePathStyle: true, region: process.env.AWS_REGION, endpoint: process.env.AWS_ENDPOINT_URL_S3 });

const reply = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'access-control-allow-origin': SITE,
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
  },
});

const paystack = async (path, body) => {
  const res = await fetch('https://api.paystack.co' + path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + process.env.PAYSTACK_SECRET_KEY, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return res.json();
};

async function pay(request) {
  const { email = '', phone = '' } = await request.json().catch(() => ({}));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: 'Enter a correct email address.' }, 400);
  const reference = 'VLC-' + crypto.randomUUID();
  await db.query('insert into students (email, phone, reference) values ($1, $2, $3)', [email, String(phone).slice(0, 20), reference]);
  const out = await paystack('/transaction/initialize', { email, amount: PRICE, currency: 'GHS', reference, callback_url: PAGE });
  if (!out.status) return reply({ error: 'Payment could not start. Try again.' }, 502);
  return reply({ url: out.data.authorization_url });
}

async function verify(reference) {
  const find = () => db.query('select status, access_token from students where reference = $1', [reference]);
  let { rows: [student] } = await find();
  if (!student) return reply({ error: 'We could not find that payment reference.' }, 404);
  if (student.status !== 'paid') {
    const out = await paystack('/transaction/verify/' + encodeURIComponent(reference));
    const t = out.data;
    if (!out.status || t.status !== 'success' || t.currency !== 'GHS' || t.amount < PRICE)
      return reply({ error: 'Payment not confirmed yet. Wait a minute and try again.' }, 402);
    await db.query(`update students set status = 'paid', access_token = $2, paid_at = now(),
      expires_at = now() + interval '30 days' where reference = $1 and status <> 'paid'`, [reference, crypto.randomUUID()]);
    ({ rows: [student] } = await find());
  }
  return reply({ token: student.access_token });
}

async function lessons(token) {
  const { rows: [student] } = await db.query(
    `select id, phone, email, expires_at from students where access_token = $1 and status = 'paid' and expires_at > now()`, [token]);
  if (!student) return reply({ error: 'This access has ended or is not correct.' }, 403);
  const list = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET }));
  const videos = await Promise.all((list.Contents || [])
    .filter(o => /\.(mp4|mov)$/i.test(o.Key))
    .sort((a, b) => a.Key.localeCompare(b.Key, undefined, { numeric: true }))
    .map(o => getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: o.Key }), { expiresIn: 3600 })));
  const tag = (student.phone || student.email) + ' · VLC' + student.id;
  return reply({ videos, tag, expires: student.expires_at, help: process.env.HELP_WHATSAPP || '' });
}

const handler = {
  async fetch(request) {
    const url = new URL(request.url);
    try {
      if (request.method === 'OPTIONS') return reply({});
      if (request.method === 'POST' && url.pathname === '/pay') return await pay(request);
      if (url.pathname === '/verify') return await verify(url.searchParams.get('reference') || '');
      if (url.pathname === '/lessons') return await lessons(url.searchParams.get('t') || '');
      return reply({ ok: true, name: 'Voss Lyrics Class' });
    } catch (error) {
      console.error(error);
      return reply({ error: 'Something went wrong. Try again.' }, 500);
    }
  },
};
export default handler;
