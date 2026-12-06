(() => {
  let preference = 'system';
  try { preference = localStorage.getItem('duramente-theme') || 'system'; } catch {}
  const resolved = ['dark', 'light'].includes(preference)
    ? preference
    : (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePreference = preference;
})();
