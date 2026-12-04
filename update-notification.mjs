export function availableUpdates(packages, baselines) {
  const hosting = baselines.filter(b => b.source === 'hosting').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!hosting) return { state: 'unknown', packages: [] };
  const newer = version => {
    if (!/^\d+\.\d+\.\d+$/.test(version || '')) return false;
    const a = version.split('.').map(Number), b = hosting.version.split('.').map(Number);
    for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; }
    return false;
  };
  const available = packages.filter(p => p.status !== 'installed_verified' && newer(p.version)
    && p.previousVersion === hosting.version && baselines.find(b => b.id === p.baselineId)?.digest === hosting.digest);
  return { state: available.length ? 'available' : 'current', packages: available.map(p => ({ id: p.id, version: p.version })), hostingVersion: hosting.version, snapshotAt: hosting.createdAt };
}
