/*
 *  Copyright 2026 LiteFarm.org
 *  This file is part of LiteFarm.
 *
 *  LiteFarm is free software: you can redistribute it and/or modify
 *  it under the terms of the GNU General Public License as published by
 *  the Free Software Foundation, either version 3 of the License, or
 *  (at your option) any later version.
 *
 *  LiteFarm is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 *  GNU General Public License for more details, see <https://www.gnu.org/licenses/>.
 */

/**
 * Pins the behaviour of the app's i18next setup (src/locales/i18n.js) so that
 * i18next / react-i18next / i18next-http-backend major upgrades can be verified:
 * backend loadPath + query string, offline fallback backend, plural keys,
 * interpolation escaping, fallback / supported languages, and react bindings.
 */

import { ReactElement, Suspense } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import type { i18n as I18n } from 'i18next';
import { I18nextProvider, Trans, useTranslation } from 'react-i18next';
import { APP_VERSION } from '../util/constants';

const LOCALE_FILES = import.meta.glob('../../public/locales/*/*.json', {
  eager: true,
  import: 'default',
}) as Record<string, Record<string, unknown>>;
const locale = (lng: string, ns: string) =>
  LOCALE_FILES[`../../public/locales/${lng}/${ns}.json`] as Record<string, any>;

// The HTTP backend is the first backend in the chain. Act as the static file server: record
// every URL requested and serve public/locales/<lng>/<ns>.json, or 404 while `httpDown` is set
// so that the chained offline backend (resources-to-backend) has to serve the files.
let httpDown = false;
const fetchMock = vi.fn(async (input: string | URL | Request) => {
  const match = String(input).match(/^\/locales\/([^/?#]+)\/([^/?#]+)\.json(\?.*)?$/);
  const body = match && locale(match[1], match[2]);
  if (httpDown || !body) return new Response('not found', { status: 404, statusText: 'Not Found' });
  return new Response(JSON.stringify(body), { status: 200 });
});
const requestedUrls = () => fetchMock.mock.calls.map(([input]) => String(input));

let i18n: I18n;

beforeAll(async () => {
  vi.stubGlobal('fetch', fetchMock);
  localStorage.removeItem('litefarm_lang');
  i18n = (await import('../locales/i18n')).default as I18n;
  if (!i18n.isInitialized) {
    await new Promise<void>((resolve) => i18n.on('initialized', () => resolve()));
  }
  await i18n.changeLanguage('en');
  await i18n.loadNamespaces(['translation', 'common', 'message']);
});

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('en');
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('backend chain', () => {
  test('HTTP backend requests /locales/{{lng}}/{{ns}}.json for every configured namespace', () => {
    const urls = requestedUrls();
    for (const ns of ['translation', 'common', 'message', 'crop', 'animal', 'task']) {
      expect(urls).toContain(`/locales/en/${ns}.json`);
    }
    // Note: `queryStringParams: { v: APP_VERSION }` sits on the chained-backend options, not in
    // backendOptions[0], so it is not forwarded to the HTTP backend: no `?v=` is appended today.
    expect(APP_VERSION).toBeTruthy();
    for (const url of urls) {
      expect(url).toMatch(/^\/locales\/[a-z]{2}\/[a-z_]+\.json$/);
    }
  });

  test('serves translations loaded over HTTP', () => {
    expect(i18n.t('common:TODAY')).toBe(locale('en', 'common').TODAY);
    expect(i18n.t('message:REPEAT_PLAN.SUCCESS.POST', { planName: 'X' })).toBe(
      'X repeated successfully',
    );
  });

  test('loads a non-default language over HTTP', async () => {
    await i18n.changeLanguage('fr');
    expect(requestedUrls()).toContain('/locales/fr/translation.json');
    expect(i18n.t('common:TODAY')).toBe(locale('fr', 'common').TODAY);
  });

  test('falls back to the bundled offline locale files when the HTTP backend fails', async () => {
    httpDown = true;
    try {
      i18n.removeResourceBundle('en', 'common');
      expect(i18n.t('common:TODAY')).toBe('TODAY');
      await i18n.reloadResources(['en'], ['common']);
      expect(i18n.t('common:TODAY')).toBe(locale('en', 'common').TODAY);
    } finally {
      httpDown = false;
    }
  });
});

describe('languages', () => {
  test('starts in en (supported, detected from navigator) with en as resolved language', () => {
    expect(i18n.language).toBe('en');
    expect(i18n.resolvedLanguage).toBe('en');
  });

  test('a regional variant of a supported language resolves to the base language', async () => {
    await i18n.changeLanguage('es-MX');
    expect(i18n.resolvedLanguage).toBe('es');
    expect(i18n.t('common:TODAY')).toBe(locale('es', 'common').TODAY);
  });

  test('unsupported language codes fall back to en', async () => {
    await i18n.changeLanguage('km');
    expect(i18n.language).toBe('en');
    await i18n.changeLanguage('zz');
    expect(i18n.language).toBe('en');
  });

  test('crafted language codes never reach the HTTP backend URL', async () => {
    const before = fetchMock.mock.calls.length;
    for (const lng of ['../../evil', 'en?admin=1', 'en&ns=x', '//evil.example', 'http:x']) {
      await i18n.changeLanguage(lng);
      expect(i18n.language).toBe('en');
    }
    const newUrls = requestedUrls().slice(before);
    for (const url of newUrls) {
      expect(url).not.toMatch(/\.\.|admin|evil|&ns=|http:/);
    }
  });

  test('changeLanguage works unbound (redux-saga `call(i18n.changeLanguage, lng)`) and resolves to t', async () => {
    const { changeLanguage } = i18n;
    const t = await changeLanguage('es');
    expect(i18n.language).toBe('es');
    expect(t('common:TODAY')).toBe(locale('es', 'common').TODAY);
  });

  test('a key missing in the active language falls back to en', async () => {
    i18n.addResource('en', 'common', 'ONLY_IN_EN_FOR_TEST', 'english only');
    await i18n.changeLanguage('es');
    expect(i18n.t('common:ONLY_IN_EN_FOR_TEST')).toBe('english only');
  });

  test('a missing key returns the key', () => {
    expect(i18n.t('common:NOT_A_REAL_KEY')).toBe('NOT_A_REAL_KEY');
    expect(i18n.t('NOT.A.REAL.KEY')).toBe('NOT.A.REAL.KEY');
  });
});

describe('plurals (JSON v4 _one/_other/_many suffixes)', () => {
  test('en _one / _other', () => {
    expect(i18n.t('ADD_ANIMAL.ANIMALS_TOTAL', { count: 1 })).toBe('1 animal total');
    expect(i18n.t('ADD_ANIMAL.ANIMALS_TOTAL', { count: 0 })).toBe('0 animals total');
    expect(i18n.t('ADD_ANIMAL.ANIMALS_TOTAL', { count: 7 })).toBe('7 animals total');
  });

  test('fr _one / _many / _other', async () => {
    await i18n.changeLanguage('fr');
    expect(i18n.t('HOVERPILL.PLUS_OTHERS_COUNT', { count: 1 })).toBe('+ 1 autre');
    expect(i18n.t('HOVERPILL.PLUS_OTHERS_COUNT', { count: 2 })).toBe('+ 2 autres');
    expect(i18n.t('HOVERPILL.PLUS_OTHERS_COUNT', { count: 1000000 })).toBe('+ 1000000 autres');
    expect(i18n.t('ANIMAL.ANIMAL_COUNT', { count: 0 })).toBe('0 animal');
    expect(i18n.t('ANIMAL.ANIMAL_COUNT', { count: 3 })).toBe('3 animaux');
  });
});

describe('interpolation escaping', () => {
  const hostile = `<img src=x onerror="alert(1)"> & 'Tom's' a/b`;

  test('values are HTML-escaped by default (escapeValue is not disabled globally)', () => {
    expect(i18n.t('message:REPEAT_PLAN.SUCCESS.POST', { planName: hostile })).toBe(
      '&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;Tom&#39;s&#39; a&#x2F;b repeated successfully',
    );
  });

  test('per-call escapeValue: false returns the raw value (React escapes it when rendering)', () => {
    expect(
      i18n.t('message:REPEAT_PLAN.SUCCESS.POST', {
        planName: hostile,
        interpolation: { escapeValue: false },
      }),
    ).toBe(`${hostile} repeated successfully`);
  });

  test('locale files contain no null or empty values (returnNull/returnEmptyString are moot)', () => {
    const offenders: string[] = [];
    const walk = (obj: unknown, prefix: string) => {
      if (obj === null || obj === '') offenders.push(prefix);
      else if (typeof obj === 'object')
        for (const [k, v] of Object.entries(obj as object)) walk(v, `${prefix}.${k}`);
    };
    for (const [file, content] of Object.entries(LOCALE_FILES)) walk(content, file);
    expect(offenders).toEqual([]);
  });
});

describe('react-i18next bindings', () => {
  const UsesHook = ({ name }: { name: string }) => {
    const { t } = useTranslation(['message', 'common']);
    return (
      <div>
        <p data-testid="plain">{t('REPEAT_PLAN.SUCCESS.POST', { planName: name })}</p>
        <p data-testid="raw">
          {t('REPEAT_PLAN.SUCCESS.POST', {
            planName: name,
            interpolation: { escapeValue: false },
          })}
        </p>
        <p data-testid="common">{t('common:TODAY')}</p>
      </div>
    );
  };

  const renderWithI18n = (ui: ReactElement) =>
    render(
      <I18nextProvider i18n={i18n}>
        <Suspense fallback="loading">{ui}</Suspense>
      </I18nextProvider>,
    );

  test('useTranslation with namespaces renders translations; React escapes raw values', async () => {
    renderWithI18n(<UsesHook name="<b>Bean</b> & Co" />);
    expect((await screen.findByTestId('plain')).textContent).toBe(
      '&lt;b&gt;Bean&lt;&#x2F;b&gt; &amp; Co repeated successfully',
    );
    expect(screen.getByTestId('raw').textContent).toBe('<b>Bean</b> & Co repeated successfully');
    expect(screen.getByTestId('raw').querySelector('b')).toBeNull();
    expect(screen.getByTestId('common').textContent).toBe(locale('en', 'common').TODAY);
  });

  test('Trans renders mapped components and interpolates escaped values as text', async () => {
    const { container } = renderWithI18n(
      <Trans
        i18nKey="ADD_TASK.TASK_WAGE.TASK_WAGE_SET"
        values={{ wage: '<i>$12</i>' }}
        components={{ strong: <strong /> }}
      />,
    );
    await screen.findByText(/hourly wage/);
    const strong = container.querySelector('strong');
    expect(strong).not.toBeNull();
    // Trans escapes interpolated values like t() does, and React then renders them as text.
    expect(strong!.textContent).toBe('&lt;i&gt;$12&lt;&#x2F;i&gt; per hour');
    expect(container.querySelector('i')).toBeNull();
    expect(container.textContent).toBe(
      'The hourly wage for this task is set to &lt;i&gt;$12&lt;&#x2F;i&gt; per hour',
    );
  });

  test('Trans with shouldUnescape (NoSearchResults) shows user input as text, never as markup', async () => {
    const searchTerm = `<img src=x onerror="alert(1)"> & a/b`;
    const { container } = renderWithI18n(
      <Trans i18nKey="SEARCH.NO_RESULTS_FOR" shouldUnescape>
        Sorry, we couldn&apos;t find any results for your search term
        <b>&apos;{{ searchTerm } as any}&apos;</b>
      </Trans>,
    );
    await screen.findByText(/Sorry/);
    const bold = container.querySelector('b');
    expect(bold).not.toBeNull();
    expect(bold!.textContent).toBe(`'${searchTerm}'`);
    expect(container.querySelector('img')).toBeNull();
  });
});
