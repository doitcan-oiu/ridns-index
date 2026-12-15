// React 19 ref callback. A horizontal scroller captures CSS sticky positioning
// on both axes. Only in that case move the original header with the page.
export function stickyCatalogTable(wrapper: HTMLDivElement | null) {
  const table = wrapper?.querySelector('table')
  const head = table?.tHead
  if (!wrapper || !table || !head) return

  const navbar = document.querySelector<HTMLElement>('.site-header')
  let top = 0
  const follow = () => {
    const rect = table.getBoundingClientRect()
    const offset = Math.max(0, Math.min(top - rect.top, rect.height - head.offsetHeight))
    head.style.transform = offset ? `translateY(${offset}px)` : ''
  }
  const measure = () => {
    top = navbar?.offsetHeight ?? 0
    wrapper.style.setProperty('--ml-nav-height', top + 'px')
    const scrollX = table.offsetWidth > wrapper.clientWidth
    wrapper.toggleAttribute('data-scroll-x', scrollX)
    if (scrollX) {
      window.addEventListener('scroll', follow, { passive: true })
      follow()
    } else {
      window.removeEventListener('scroll', follow)
      head.style.transform = ''
    }
  }
  const sizes = new ResizeObserver(measure)
  sizes.observe(wrapper)
  sizes.observe(table)
  if (navbar) sizes.observe(navbar)
  measure()
  return () => {
    sizes.disconnect()
    window.removeEventListener('scroll', follow)
    wrapper.removeAttribute('data-scroll-x')
    wrapper.style.removeProperty('--ml-nav-height')
    head.style.transform = ''
  }
}
