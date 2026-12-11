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
 * Pins the behaviour of the i18next instance used by the certification export
 * jobs (src/jobs/locales/i18n.js + i18nt.js) so that i18next major upgrades can
 * be verified. Uses the real i18next-fs-backend and the real locale files.
 */

import fs from 'fs';
import path from 'path';
import { i18n, t, tCrop } from '../../src/jobs/locales/i18nt.js';

const LOCALES_DIR = path.resolve('src/jobs/locales');
const LANGUAGES = ['en', 'es', 'pt', 'fr', 'de', 'hi', 'pa', 'ml', 'km', 'it'];

const readLocale = (lng) =>
  JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, lng, 'translation.json'), 'utf8'));

const waitForInit = () =>
  new Promise((resolve) => {
    if (i18n.isInitialized) return resolve();
    i18n.on('initialized', () => resolve());
  });

beforeAll(async () => {
  await waitForInit();
  await i18n.changeLanguage('en');
});

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('jobs i18n instance', () => {
  test('preloads every configured language from the fs backend loadPath', () => {
    for (const lng of LANGUAGES) {
      expect(i18n.hasResourceBundle(lng, 'translation')).toBe(true);
    }
  });

  test('destructured t (as exported by i18nt.js) still resolves keys', () => {
    expect(t('NO')).toBe('No');
    expect(t('RECORD_A.HEADER')).toBe('RECORD A - SITE IDENTIFICATION');
  });

  test('explicit namespace prefix uses the ":" nsSeparator', () => {
    expect(t('translation:RECORD_A.HEADER')).toBe('RECORD A - SITE IDENTIFICATION');
  });

  test('keys containing "/" (e.g. "N/A") are plain keys', () => {
    expect(i18n.t('N/A')).toBe('N/A');
    expect(i18n.t('Y')).toBe('Y');
  });

  test('changeLanguage switches language and translations', async () => {
    await i18n.changeLanguage('es');
    expect(i18n.language).toBe('es');
    expect(t('NO')).toBe('No');
    expect(t('Y')).toBe('S');
    expect(t('RECORD_A.HEADER')).toBe('REGISTRO A - IDENTIFICACIÓN DEL SITIO');

    await i18n.changeLanguage('fr');
    expect(i18n.language).toBe('fr');
    expect(t('NO')).toBe('Non');
  });

  test.each(LANGUAGES)('every top-level string key resolves to the %s file value', async (lng) => {
    await i18n.changeLanguage(lng);
    const resource = readLocale(lng);
    for (const [key, value] of Object.entries(resource)) {
      if (typeof value === 'string') expect(i18n.t(key)).toBe(value);
    }
  });

  test('unknown language falls back to en (fallbackLng) and keeps the requested code', async () => {
    await i18n.changeLanguage('xx');
    expect(i18n.language).toBe('xx');
    expect(t('NO')).toBe('No');
  });

  test('missing key returns the key itself', () => {
    expect(t('THIS_KEY_DOES_NOT_EXIST')).toBe('THIS_KEY_DOES_NOT_EXIST');
    expect(t('RECORD_A.NOPE')).toBe('RECORD_A.NOPE');
  });

  test('locale files contain no null or empty values (returnNull/returnEmptyString are moot)', () => {
    const offenders = [];
    const walk = (obj, prefix) => {
      if (obj === null || obj === '') offenders.push(prefix);
      else if (typeof obj === 'object')
        for (const [k, v] of Object.entries(obj)) walk(v, `${prefix}.${k}`);
    };
    for (const lng of LANGUAGES) walk(readLocale(lng), lng);
    expect(offenders).toEqual([]);
  });

  test('interpolated values are HTML-escaped by default (escapeValue: true)', () => {
    expect(
      i18n.t('NOT_A_REAL_KEY', {
        defaultValue: 'Farm: {{farm}}',
        farm: `Smith & <Sons> "Farm" 'x' a/b`,
      }),
    ).toBe('Farm: Smith &amp; &lt;Sons&gt; &quot;Farm&quot; &#39;x&#39; a&#x2F;b');
  });

  test('interpolation can be unescaped per call with escapeValue: false', () => {
    expect(
      i18n.t('NOT_A_REAL_KEY', {
        defaultValue: '{{farm}}',
        farm: 'Smith & Sons',
        interpolation: { escapeValue: false },
      }),
    ).toBe('Smith & Sons');
  });
});

describe('tCrop', () => {
  afterEach(() => {
    i18n.removeResourceBundle('en', 'crop');
    i18n.removeResourceBundle('es', 'crop');
  });

  test('returns the translation from the crop namespace when present', async () => {
    i18n.addResourceBundle('en', 'crop', { AVOCADO: 'Avocado' });
    i18n.addResourceBundle('es', 'crop', { AVOCADO: 'Aguacate' });
    expect(tCrop('AVOCADO')).toBe('Avocado');
    await i18n.changeLanguage('es');
    expect(tCrop('AVOCADO')).toBe('Aguacate');
  });

  test('falls back to en crop translation for a language without one', async () => {
    i18n.addResourceBundle('en', 'crop', { AVOCADO: 'Avocado' });
    await i18n.changeLanguage('es');
    expect(tCrop('AVOCADO')).toBe('Avocado');
  });

  test.each([
    ['CUSTOM_CROP_WITHOUT_TRANSLATION'],
    ['My heirloom tomato'],
    ['Tomato: Roma'],
    ['Mr. Smith beans'],
    ['Beans & <Peas>'],
  ])('returns the raw crop key %p (unescaped) when there is no translation', (key) => {
    expect(tCrop(key)).toBe(key);
  });
});
