# Palette Name: Chroma Minimalist

A refined, corporate-clean design system that strikes the balance between functional minimalism and vibrant visual clarity. Designed for modern dashboards, desktop GUIs, and mobile applications, this palette uses crisp neutral foundations accented by focused, high-contrast colors to guide user attention without cognitive overload.

---

## 🎨 Color Tokens

### 1. Base Neutrals (Structure & Space)
| Token | Hex | Usage / Role | Preview |
| :--- | :--- | :--- | :--- |
| **Canvas Light** | `#F8FAFC` | Main app background, large surfaces | `[   ]` |
| **Surface Off-White** | `#FFFFFF` | Cards, panels, modal dialogs, elevated containers | `[   ]` |
| **Border Subtle** | `#E2E8F0` | Dividers, card strokes, subtle grid lines | `[   ]` |
| **Text Primary** | `#0F172A` | Primary headlines, body text, high-contrast labels | `[   ]` |
| **Text Secondary** | `#64748B` | Subtitles, metadata, inactive tab text | `[   ]` |

### 2. Accent Palette (Action & Personality)
| Token | Hex | Usage / Role | Preview |
| :--- | :--- | :--- | :--- |
| **Electric Cobalt** | `#2563EB` | Primary brand action, focused states, primary buttons | `[   ]` |
| **Cyber Violet** | `#7C3AED` | Secondary focus, tag highlights, selected states | `[   ]` |
| **Emerald Green** | `#059669` | Success states, positive metrics, active indicators | `[   ]` |
| **Amber Gold** | `#D97706` | Warning badges, pending statuses, secondary alerts | `[   ]` |
| **Coral Rose** | `#E11D48` | Error states, destruct actions, urgent notifications | `[   ]` |

---

## 📐 Design System Rules

1. **The 60-30-10 Rule:**
   * **60% Neutral Base:** Use `Canvas Light` and `Surface Off-White` for 60% of the screen area to maintain maximum whitespace and clean typography.
   * **30% Structural Contrast:** Use `Text Primary`, `Text Secondary`, and `Border Subtle` for 30% of the layout to define spatial hierarchy.
   * **10% Intentional Color:** Reserve colorful accents (`Electric Cobalt`, `Cyber Violet`, etc.) strictly for interactive elements, status badges, and key metrics.

2. **No Pure Blacks:** Avoid pure `#000000` text or backgrounds. `#0F172A` delivers an ultra-clean corporate aesthetic while remaining soft on the eyes.

3. **Subtle Elevation & Borders:** Combine 1px solid `Border Subtle` strokes with soft drop shadows (`rgba(15, 23, 42, 0.04)`) rather than heavy dark shadows.

---

## 💻 Code Implementation

### Tailwind CSS (`tailwind.config.js`)
```javascript
module.exports = {
  theme: {
    extend: {
      colors: {
        canvas: '#F8FAFC',
        surface: '#FFFFFF',
        borderSubtle: '#E2E8F0',
        textPrimary: '#0F172A',
        textSecondary: '#64748B',
        brand: {
          blue: '#2563EB',
          purple: '#7C3AED',
          green: '#059669',
          amber: '#D97706',
          rose: '#E11D48',
        },
      },
    },
  },
}
```

### CSS Custom Properties (`variables.css`)
```css
:root {
  /* Neutrals */
  --color-canvas: #F8FAFC;
  --color-surface: #FFFFFF;
  --color-border-subtle: #E2E8F0;
  --color-text-primary: #0F172A;
  --color-text-secondary: #64748B;

  /* Accent Colors */
  --color-brand-blue: #2563EB;
  --color-brand-purple: #7C3AED;
  --color-brand-green: #059669;
  --color-brand-amber: #D97706;
  --color-brand-rose: #E11D48;
}
```

---

## 📱 Accessibility & Contrast Compliance

* **WCAG AA Compliant:** All text pairs (`Text Primary` on `Surface`, and white text on `Electric Cobalt` / `Coral Rose`) meet or exceed the **4.5:1** contrast ratio threshold.
* **Color-Blind Friendly:** Always pair status colors (e.g., Green for Success, Rose for Error) with explicit text labels or visual icons to ensure clarity for all users.
