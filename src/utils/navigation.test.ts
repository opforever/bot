import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NAV_TABS,
  buildNavigationUrl,
  isValidNavTab,
  isValidViewMode,
  parseStoredNavigation,
  resolveInitialNavigation,
} from './navigation';

test('navigation helpers validate view modes and tabs strictly', () => {
  for (const tab of NAV_TABS) {
    assert.equal(isValidNavTab(tab), true);
  }
  assert.equal(isValidNavTab('unknown'), false);
  assert.equal(isValidNavTab(null), false);

  assert.equal(isValidViewMode('landing'), true);
  assert.equal(isValidViewMode('workspace'), true);
  assert.equal(isValidViewMode('admin'), false);
});

test('parseStoredNavigation handles valid, partial, and malformed JSON safely', () => {
  assert.deepEqual(
    parseStoredNavigation(JSON.stringify({ viewMode: 'workspace', activeTab: 'settings' })),
    { viewMode: 'workspace', activeTab: 'settings' },
  );
  assert.equal(parseStoredNavigation('not-json'), null);
  assert.equal(parseStoredNavigation(JSON.stringify({ viewMode: 'bad', activeTab: 'audit' })), null);
  assert.equal(parseStoredNavigation(JSON.stringify({ viewMode: 'workspace', activeTab: 'bad' })), null);
  assert.equal(parseStoredNavigation(null), null);
});

test('resolveInitialNavigation keeps the user on their exact tab across page refreshes', () => {
  // Explicit workspace + tab in URL query string wins over storage
  assert.deepEqual(
    resolveInitialNavigation({
      search: '?view=workspace&tab=settings',
      storageValue: JSON.stringify({ viewMode: 'landing', activeTab: 'audit' }),
    }),
    { viewMode: 'workspace', activeTab: 'settings' },
  );

  // Legacy ?view=admin preserves stored or requested tab
  assert.deepEqual(
    resolveInitialNavigation({
      search: '?view=admin',
      storageValue: JSON.stringify({ viewMode: 'workspace', activeTab: 'reports' }),
    }),
    { viewMode: 'workspace', activeTab: 'reports' },
  );

  // ?tab=<tab> alone enters workspace directly on that tab
  assert.deepEqual(
    resolveInitialNavigation({
      search: '?tab=simulator',
      storageValue: null,
    }),
    { viewMode: 'workspace', activeTab: 'simulator' },
  );

  // ?autostart=1 opens workspace
  assert.deepEqual(
    resolveInitialNavigation({
      search: '?autostart=1',
      storageValue: null,
    }),
    { viewMode: 'workspace', activeTab: 'audit' },
  );

  // Explicit ?view=landing overrides workspace storage
  assert.deepEqual(
    resolveInitialNavigation({
      search: '?view=landing',
      storageValue: JSON.stringify({ viewMode: 'workspace', activeTab: 'review' }),
    }),
    { viewMode: 'landing', activeTab: 'review' },
  );

  // Bare root URL restores last saved workspace + tab from localStorage
  assert.deepEqual(
    resolveInitialNavigation({
      search: '',
      storageValue: JSON.stringify({ viewMode: 'workspace', activeTab: 'setup' }),
    }),
    { viewMode: 'workspace', activeTab: 'setup' },
  );

  // Brand-new visitor defaults cleanly to landing + audit
  assert.deepEqual(
    resolveInitialNavigation({
      search: '',
      storageValue: null,
    }),
    { viewMode: 'landing', activeTab: 'audit' },
  );
});

test('buildNavigationUrl preserves unrelated query params and clears view/tab on landing', () => {
  assert.equal(
    buildNavigationUrl('/', '?guild=123&autostart=1', '#top', {
      viewMode: 'workspace',
      activeTab: 'settings',
    }),
    '/?guild=123&view=workspace&tab=settings#top',
  );

  assert.equal(
    buildNavigationUrl('/', '?guild=123&view=workspace&tab=reports', '', {
      viewMode: 'landing',
      activeTab: 'reports',
    }),
    '/?guild=123',
  );

  assert.equal(
    buildNavigationUrl('/', '', '', {
      viewMode: 'landing',
      activeTab: 'audit',
    }),
    '/',
  );
});
