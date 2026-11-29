// View on the Workspace and the desk for two people, made as a deployment admin makes it, at the dashboard's own
// pages (as open-meridian/dockview's ci/e2e.py makes it for the desk): two accounts, each in an account group of
// its own; an access group naming each role of each plugin at read (from $RUN_DIR/roles, ci/workspace-desk.sh);
// pat a user group on the first account, sam one on the second; and a permission for each person on each access
// group. Then waits until each person's View holds at each plugin's host for as long as a dashboard copy goes
// between two reads of the access records. Writes each person's account to $RUN_DIR/accounts.json.
// Never prints a password. Usage: node ci/grant.mjs RUN_DIR DASHBOARD
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const [runDir, dashboard] = process.argv.slice(2);
const RECORDS_READ_EVERY = 30; // seconds
const FIRST_REPORT = 300; // seconds: until a plugin's first report, an access group naming it is refused
const NOT_REPORTED = (instance) => `no plugin ${instance} has reported`;
const roles = fs.readFileSync(path.join(runDir, 'roles'), 'utf8').trim().split('\n')
  .map((line) => line.trim().split(/\s+/)).map(([instance, ...held]) => ({ instance, held }));

const say = (text) => console.log(`grant: ${text}`);
const words = (html, most = 400) => html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').split(/\s+/).join(' ').trim().slice(0, most);
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

async function until(what, seconds, check, every = 3) {
  const began = Date.now();
  while (Date.now() - began < seconds * 1000) {
    const found = await check();
    if (found) { say(`${what} after ${Math.round((Date.now() - began) / 1000)}s`); return found; }
    await sleep(every);
  }
  throw new Error(`${what} never happened in ${seconds}s`);
}

async function signIn(page, file) {
  const person = JSON.parse(fs.readFileSync(path.join(runDir, file), 'utf8'));
  await page.goto(`${dashboard}/sign-in`);
  await page.fill('#name', person.name);
  await page.fill('#password', person.password);
  await Promise.all([page.waitForNavigation(), page.click('button[type=submit]')]);
  return person.name;
}

async function token(page, at) {
  await page.goto(`${dashboard}${at}`);
  return (await page.getAttribute('input[name=form_token]', 'value', { timeout: 30_000 })) || '';
}

// A form as a browser posts it, pairs in order; the answer, unjudged.
function send(page, at, pairs) {
  const body = new URLSearchParams(pairs).toString();
  return page.request.post(`${dashboard}${at}`, { data: body, headers: { 'content-type': 'application/x-www-form-urlencoded' }, maxRedirects: 0 });
}

async function taken(page, at, answer, what) {
  if (![200, 302, 303].includes(answer.status())) throw new Error(`${what} answered ${answer.status()}: ${words(await answer.text())}`);
  if (answer.status() === 200) { say(`${what}: 200`); return; }
  const where = answer.headers().location || '';
  const landed = await page.request.get(new URL(where, `${dashboard}${at}`).href);
  const notices = [...(await landed.text()).matchAll(/<p class="notice[^"]*">([\s\S]*?)<\/p>/g)].map((m) => words(m[1]));
  say(`${what}: ${answer.status()}, which answers ${landed.status()}: ${notices.join(' | ') || 'no notice'}`);
}

// The identifier the dashboard minted for a record named so, from the admin page's rows.
async function minted(page, name, section = '') {
  let body = await (await page.request.get(`${dashboard}/admin`)).text();
  if (section) body = (body.split(`<h2>${section}</h2>`)[1] ?? body).split('</table>')[0];
  const found = new RegExp(`<tr data-id="([^"]+)" data-name="${escape(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).exec(body);
  return found ? found[1] : '';
}

// A record defined at its form, and its identifier. With `instance`, while the deployment answers that it has not
// heard from that plugin, the form is posted again (a refused one changed nothing); any other refusal fails at once.
async function defined(page, at, field, name, extra, { section = '', instance = '' } = {}) {
  const sent = async () => {
    const found = await minted(page, name, section);
    const form = await token(page, '/admin');
    const answer = await send(page, at, [['form_token', form], [field, found], ['name', name], ...extra]);
    if (instance && answer.status() === 400 && words(await answer.text(), 4000).includes(NOT_REPORTED(instance))) {
      say(`${name} not defined yet: ${NOT_REPORTED(instance)}`);
      return null;
    }
    return answer;
  };
  const answer = instance ? await until(`the deployment hearing from ${instance}`, FIRST_REPORT, sent, 2) : await sent();
  await taken(page, at, answer, `${name} defined`);
  return until(`${name} listed`, 90, () => minted(page, name, section), 3);
}

// The person's View, in force at every dashboard copy: each plugin answered at its own host, through the way in
// its area's frame takes, on every asking for as long as a copy goes between two reads of the access records.
async function inForce(page, who) {
  for (const { instance } of roles) {
    let since = 0;
    await until(`${who}'s View in force at ${instance}'s host`, 150, async () => {
      const answer = await page.request.get(`${dashboard}/plugins/${instance}/enter?level=read`);
      const host = `${instance}.plugins.${new URL(dashboard).hostname}`;
      if (answer.status() !== 200 || new URL(answer.url()).hostname !== host) {
        say(`${who}'s View on ${instance} is not in force everywhere yet: ${answer.status()}`);
        since = 0;
        return false;
      }
      since = since || Date.now();
      return Date.now() - since >= RECORDS_READ_EVERY * 1000;
    }, 2);
  }
}

const browser = await chromium.launch();
try {
  const admin = await (await browser.newContext()).newPage();
  await signIn(admin, 'person.json');
  const access = [];
  for (const { instance, held } of roles) {
    for (const role of held) {
      access.push(await defined(admin, '/admin/access-groups', 'access_group_id', `Desktop ${instance} ${role} view`,
        [['entries', `${instance} ${role} read`]], { instance }));
    }
  }
  const accounts = {};
  for (const [person, letter] of [['pat', 'A'], ['sam', 'B']]) {
    const account = await defined(admin, '/admin/accounts', 'account_id', `Desktop account ${letter}`, [], { section: 'Accounts' });
    const group = await defined(admin, '/admin/account-groups', 'account_group_id', `Desktop accounts ${letter}`, [['account_ids', account]]);
    const users = await defined(admin, '/admin/user-groups', 'user_group_id', `Desktop readers ${letter}`, [['login', `local|${person}`]]);
    for (const each of access) {
      const form = await token(admin, '/admin');
      await taken(admin, '/admin/permissions', await send(admin, '/admin/permissions', [['form_token', form],
        ['user_group_id', users], ['account_group_id', group], ['access_group_id', each]]), `View for ${person} on ${account}, ${each}`);
    }
    accounts[person] = account;
  }
  await inForce(admin, 'pat');
  const sam = await (await browser.newContext()).newPage();
  await signIn(sam, 'person2.json');
  await inForce(sam, 'sam');
  fs.writeFileSync(path.join(runDir, 'accounts.json'), JSON.stringify(accounts));
  say(`pat on ${accounts.pat}, sam on ${accounts.sam}, View on ${roles.map((r) => `${r.instance} (${r.held.join(', ')})`).join(' and ')}`);
} finally {
  await browser.close();
}
