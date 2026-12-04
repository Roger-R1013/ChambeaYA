import { useEffect, type RefObject } from 'react'

// Punto de quiebre md de Tailwind, compartido por los estilos y las interacciones de la pantalla Buscar.
export const SEARCH_MOBILE_MEDIA = '(width < 48rem)'

export function useSearchViewport(layout: RefObject<HTMLDivElement | null>, enabled: boolean) {
  useEffect(() => {
    const element = layout.current
    const viewport = window.visualViewport
    if (!enabled || !element || !viewport) return

    const mobile = window.matchMedia(SEARCH_MOBILE_MEDIA)
    let frame = 0
    let layoutWidth = window.innerWidth
    let restingHeight = window.innerHeight

    function update() {
      if (!element || !viewport) return
      const input = element.querySelector('input[type="search"]:focus')
      if (!input || window.innerWidth !== layoutWidth) {
        layoutWidth = window.innerWidth
        restingHeight = window.innerHeight
      }
      const keyboard = mobile.matches && input && viewport.scale === 1
        && Math.max(window.innerHeight, restingHeight) - viewport.height > 70
      if (keyboard) {
        element.style.setProperty('--search-visible-height', `${Math.floor(viewport.height)}px`)
        element.style.setProperty('--search-visible-top', `${viewport.offsetTop}px`)
        element.dataset.searchKeyboard = ''
      } else {
        element.style.removeProperty('--search-visible-height')
        element.style.removeProperty('--search-visible-top')
        delete element.dataset.searchKeyboard
      }
    }

    function schedule() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(update)
    }

    viewport.addEventListener('resize', schedule)
    viewport.addEventListener('scroll', schedule)
    mobile.addEventListener('change', schedule)
    element.addEventListener('focusin', schedule)
    element.addEventListener('focusout', schedule)
    return () => {
      viewport.removeEventListener('resize', schedule)
      viewport.removeEventListener('scroll', schedule)
      mobile.removeEventListener('change', schedule)
      element.removeEventListener('focusin', schedule)
      element.removeEventListener('focusout', schedule)
      cancelAnimationFrame(frame)
      element.style.removeProperty('--search-visible-height')
      element.style.removeProperty('--search-visible-top')
      delete element.dataset.searchKeyboard
    }
  }, [layout, enabled])
}
