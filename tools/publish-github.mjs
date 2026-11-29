/**
 * Публикация Pastry OS на GitHub через REST API — git на машине не нужен.
 *
 *   GH_TOKEN=ghp_... node tools/publish-github.mjs --repo pastry-os [--owner имя] [--dry]
 *
 * Что делает:
 *   1. проверяет токен и владельца;
 *   2. создаёт репозиторий, если его нет;
 *   3. загружает ВСЕ файлы проекта одним git-деревом (без node_modules/dist/.cache);
 *   4. создаёт коммит в ветку main;
 *   5. включает GitHub Pages в режиме «GitHub Actions».
 *
 * Токен нужен fine-grained: Contents (read/write), Actions (read/write), Pages (read/write).
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

const API = 'https://api.github.com';
const ROOT = resolve(process.argv[1] ? join(process.argv[1], '..', '..') : '.');
const EXCLUDED_DIRS = new Set(['node_modules', 'dist', 'dev-dist', '.cache', 'coverage', '.git', '.tmp']);
const EXCLUDED_FILES = new Set(['.DS_Store', 'Thumbs.db']);

function arg(name, fallback = '') {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  return process.argv[index + 1] ?? fallback;
}

const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN ?? '';
const repoName = arg('repo', 'pastry-os');
const dryRun = process.argv.includes('--dry');

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      files.push(...(await walk(full)));
      continue;
    }
    if (!entry.isFile() || EXCLUDED_FILES.has(entry.name)) continue;
    if (entry.name === '.env' || entry.name.startsWith('.env.')) continue;
    files.push(full);
  }
  return files;
}

async function gh(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'pastry-os-publisher',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const message = data?.message ?? response.statusText;
    const error = new Error(`${options.method ?? 'GET'} ${path} → ${response.status}: ${message}`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

async function main() {
  const files = await walk(ROOT);
  const totalBytes = (await Promise.all(files.map(async (file) => (await stat(file)).size))).reduce((a, b) => a + b, 0);

  console.log(`Файлов к загрузке: ${files.length} (${(totalBytes / 1024).toFixed(0)} КБ)`);
  if (dryRun) {
    for (const file of files.slice(0, 15)) console.log('  ·', relative(ROOT, file).split(sep).join('/'));
    if (files.length > 15) console.log(`  … и ещё ${files.length - 15}`);
    console.log('Dry-run: ничего не отправлено.');
    return;
  }

  if (!token) throw new Error('Нужен токен: переменная окружения GH_TOKEN');

  const user = await gh('/user');
  const owner = arg('owner', user.login);
  console.log(`Аккаунт: ${owner}`);

  let repo = null;
  try {
    repo = await gh(`/repos/${owner}/${repoName}`);
    console.log(`Репозиторий существует: ${repo.html_url}`);
  } catch (error) {
    if (error.status !== 404) throw error;
    try {
      repo = await gh('/user/repos', {
        method: 'POST',
        body: {
          name: repoName,
          description: 'Pastry OS — PWA для кондитера: склад, рецепты, заказы, финансы',
          private: false,
          has_issues: true,
          has_wiki: false,
          auto_init: false,
        },
      });
      console.log(`Репозиторий создан: ${repo.html_url}`);
    } catch (createError) {
      if (createError.status === 403 || createError.status === 404) {
        console.error(
          [
            '',
            'Токен не может создать репозиторий. Fine-grained токены GitHub этого не умеют —',
            'это ограничение платформы, а не прав внутри репозитория.',
            '',
            'Как закрыть одним действием:',
            `  1. Откройте https://github.com/new?name=${repoName}`,
            '  2. Public, галочку «Add a README» НЕ ставьте',
            '  3. Create repository — и запустите этот скрипт снова',
            '',
            'Либо пришлите классический токен со scope repo + workflow: он создаст репозиторий сам.',
            '',
          ].join('\n'),
        );
        process.exit(2);
      }
      throw createError;
    }
  }

  const tree = [];
  for (const file of files) {
    const path = relative(ROOT, file).split(sep).join('/');
    const content = await readFile(file, 'utf8');
    tree.push({ path, mode: '100644', type: 'blob', content });
  }

  const treeResult = await gh(`/repos/${owner}/${repoName}/git/trees`, {
    method: 'POST',
    body: { tree },
  });

  let parents = [];
  try {
    const branch = await gh(`/repos/${owner}/${repoName}/git/ref/heads/main`);
    parents = [branch.object.sha];
  } catch {
    parents = [];
  }

  const commit = await gh(`/repos/${owner}/${repoName}/git/commits`, {
    method: 'POST',
    body: {
      message: `Pastry OS: ${new Date().toISOString().slice(0, 10)} — склад, рецепты, заказы, финансы, бэкапы`,
      tree: treeResult.sha,
      parents,
    },
  });

  if (parents.length === 0) {
    await gh(`/repos/${owner}/${repoName}/git/refs`, {
      method: 'POST',
      body: { ref: 'refs/heads/main', sha: commit.sha },
    });
  } else {
    await gh(`/repos/${owner}/${repoName}/git/refs/heads/main`, {
      method: 'PATCH',
      body: { sha: commit.sha, force: false },
    });
  }
  console.log(`Коммит: ${commit.sha.slice(0, 7)} (${tree.length} файлов)`);

  try {
    await gh(`/repos/${owner}/${repoName}`, { method: 'PATCH', body: { default_branch: 'main' } });
  } catch {
    // не критично
  }

  try {
    await gh(`/repos/${owner}/${repoName}/pages`, {
      method: 'POST',
      body: { build_type: 'workflow' },
    });
    console.log('GitHub Pages включён (GitHub Actions).');
  } catch (error) {
    if (error.status === 409) console.log('GitHub Pages уже включён.');
    else console.log(`Pages: ${error.message} — включите вручную: Settings → Pages → Source: GitHub Actions`);
  }

  console.log(`\nСайт появится через 1–2 минуты: https://${owner}.github.io/${repoName}/`);
  console.log(`Репозиторий: ${repo.html_url}`);

  if (process.argv.includes('--wait')) {
    const url = `https://${owner}.github.io/${repoName}/`;
    console.log(`\nЖдём публикацию ${url} (до 8 минут)…`);
    const deadline = Date.now() + 8 * 60_000;
    let attempt = 0;
    while (Date.now() < deadline) {
      attempt += 1;
      try {
        const response = await fetch(url, { redirect: 'follow' });
        if (response.ok) {
          const html = await response.text();
          const assetsOk = /assets\/index-/.test(html);
          console.log(`Готово: ${url} (HTTP ${response.status}, ассеты ${assetsOk ? 'на месте' : 'не найдены'})`);
          return;
        }
        console.log(`  попытка ${attempt}: HTTP ${response.status}`);
      } catch (error) {
        console.log(`  попытка ${attempt}: ${error.message}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 15_000));
    }
    console.log('Сайт пока не ответил — проверьте вкладку Actions в репозитории.');
  }
}

main().catch((error) => {
  console.error('Ошибка публикации:', error.message);
  if (error.data) console.error(JSON.stringify(error.data, null, 2));
  process.exit(1);
});
