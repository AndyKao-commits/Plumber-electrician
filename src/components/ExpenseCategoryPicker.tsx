import type { ExpenseCategory } from '@/hooks/useExpenseCategories'

function CategoryGlyph({ name }: { name: string }) {
  const common = {
    viewBox: '0 0 24 24',
    width: 30,
    height: 30,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  }

  switch (name) {
    case '加油':
      return (
        <svg {...common}>
          <path d="M4 21V4a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v17" />
          <path d="M4 9h11" />
          <path d="M7 6h5" />
          <path d="M15 7h2l3 3v8a2 2 0 0 1-4 0v-5" />
        </svg>
      )
    case '餐飲':
      return (
        <svg {...common}>
          <path d="M7 2v8M4 2v5a3 3 0 0 0 6 0V2M7 10v12" />
          <path d="M16 2v20M16 2c4 2 4 7 0 9" />
        </svg>
      )
    case '材料':
      return (
        <svg {...common}>
          <path d="m12 2 8 4.5v9L12 20l-8-4.5v-9L12 2Z" />
          <path d="m4 6.5 8 4.5 8-4.5M12 11v9" />
        </svg>
      )
    case '裝備':
      return (
        <svg {...common}>
          <path d="M4 13h16" />
          <path d="M6 13a6 6 0 0 1 12 0" />
          <path d="M9 13V8M15 13V8" />
          <path d="M3 13v3h18v-3" />
        </svg>
      )
    case '工具':
      return (
        <svg {...common}>
          <path d="M14 6a5 5 0 0 0-6.8 6.3L2.5 17a2.1 2.1 0 0 0 3 3l4.7-4.7A5 5 0 0 0 16.5 8l-3 3-2.5-2.5 3-3Z" />
        </svg>
      )
    case '停車':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M9 17V7h4a3 3 0 0 1 0 6H9M9 13h4" />
        </svg>
      )
    case '交通':
      return (
        <svg {...common}>
          <path d="M3 16V9l2-4h11l3 4v7" />
          <path d="M5 16h14M6 10h10" />
          <circle cx="6.5" cy="17.5" r="1.5" />
          <circle cx="17.5" cy="17.5" r="1.5" />
        </svg>
      )
    case '車輛維修':
      return (
        <svg {...common}>
          <path d="M4 15V9l2-3h10l2 3v6" />
          <path d="M6 10h10" />
          <circle cx="7" cy="16.5" r="1.5" />
          <circle cx="17" cy="16.5" r="1.5" />
          <path d="m18.5 4 2 2M20.5 4l-2 2" />
        </svg>
      )
    case '設備租借':
      return (
        <svg {...common}>
          <path d="M3 18h18M5 18v-7h14v7" />
          <path d="M7 11V7h3l2 4M15 11V6h3" />
          <path d="m16 6 2-3 2 3" />
        </svg>
      )
    case '外包工資':
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="3" />
          <circle cx="17" cy="9" r="2.5" />
          <path d="M2.5 20a5.5 5.5 0 0 1 11 0M13 20a4 4 0 0 1 8 0" />
        </svg>
      )
    case '廢棄物清運':
      return (
        <svg {...common}>
          <path d="M4 7h16M9 3h6l1 4H8l1-4Z" />
          <path d="m6 7 1 14h10l1-14" />
          <path d="M10 11v6M14 11v6" />
        </svg>
      )
    case '運費':
      return (
        <svg {...common}>
          <path d="M3 6h11v10H3zM14 10h4l3 3v3h-7z" />
          <circle cx="7" cy="18" r="2" />
          <circle cx="18" cy="18" r="2" />
        </svg>
      )
    case '通訊費':
      return (
        <svg {...common}>
          <rect x="7" y="2" width="10" height="20" rx="2" />
          <path d="M10 5h4M11 18h2" />
        </svg>
      )
    case '租金':
      return (
        <svg {...common}>
          <path d="M4 21V8h16v13M8 21v-5h8v5" />
          <path d="M7 8V4h4v4M15 8V2h3v6" />
        </svg>
      )
    case '保險規費':
      return (
        <svg {...common}>
          <path d="M12 2 19 5v6c0 5-3 9-7 11-4-2-7-6-7-11V5l7-3Z" />
          <path d="m9 12 2 2 4-5" />
        </svg>
      )
    case '雜支':
      return (
        <svg {...common}>
          <path d="M6 3h12v18H6z" />
          <path d="M9 7h6M9 11h6M9 15h4" />
        </svg>
      )
    default:
      return (
        <svg {...common}>
          <path d="M4 7h16v13H4zM7 4h10v3" />
          <path d="M8 11h8M8 15h5" />
        </svg>
      )
  }
}

const BUILT_IN_GLYPHS = new Set([
  '加油',
  '餐飲',
  '材料',
  '裝備',
  '工具',
  '停車',
  '交通',
  '車輛維修',
  '設備租借',
  '外包工資',
  '廢棄物清運',
  '運費',
  '通訊費',
  '租金',
  '保險規費',
  '雜支',
])

export function ExpenseCategoryPicker({
  categories,
  value,
  onChange,
  disabled = false,
  compact = false,
}: {
  categories: ExpenseCategory[]
  value: string
  onChange: (id: string) => void
  disabled?: boolean
  compact?: boolean
}) {
  return (
    <div
      className={`expense-category-grid${compact ? ' is-compact' : ''}`}
      role="radiogroup"
      aria-label="支出項目"
    >
      {categories.map((category) => {
        const selected = category.id === value
        return (
          <button
            key={category.id}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`expense-category-card${selected ? ' is-selected' : ''}`}
            onClick={() => onChange(category.id)}
            disabled={disabled}
          >
            <span className="expense-category-icon" aria-hidden="true">
              {BUILT_IN_GLYPHS.has(category.name) ? (
                <CategoryGlyph name={category.name} />
              ) : category.icon ? (
                <span className="expense-category-db-icon">{category.icon}</span>
              ) : (
                <CategoryGlyph name={category.name} />
              )}
            </span>
            <span>{category.name}</span>
          </button>
        )
      })}
    </div>
  )
}
