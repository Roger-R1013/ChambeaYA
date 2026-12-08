export type DirectoryScope = 'city' | 'zone'

export function DirectoryScopeControl({ scope, onChange, zoneLabel = 'Mi zona' }: {
  scope: DirectoryScope
  onChange: (scope: DirectoryScope) => void
  zoneLabel?: string
}) {
  const options = [['city', 'Toda Santa Cruz'], ['zone', zoneLabel]] as const
  return <div className="grid grid-cols-2 gap-1 rounded-lg bg-surface-muted p-1" role="group" aria-label="Alcance del directorio">
    {options.map(([id, label]) => <button key={id} type="button" aria-pressed={scope === id} onClick={() => onChange(id)}
      className="min-h-11 rounded-md px-3 text-caption leading-tight font-semibold text-ink-muted transition-colors hover:text-ink aria-pressed:bg-white aria-pressed:text-primary-800 aria-pressed:shadow-sm">
      {label}
    </button>)}
  </div>
}
