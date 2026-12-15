import { useEffect, useRef } from 'react'

const limit = (value: number) => Math.max(0, Math.min(value, 1))

// The canvas, text sweep, progress rail and console share one scroll timeline.
// All content remains usable when WebGL or animation is unavailable.
export default function PortalScene({ stage }: { stage: (n: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const root = canvas.closest('main')!
    const spot = root.querySelector<HTMLElement>('#orbit-anchor')!
    const hero = root.querySelector<HTMLElement>('.portal-hero')!
    const copy = root.querySelector<HTMLElement>('.hero-copy')!
    const metrics = root.querySelector<HTMLElement>('.hero-metrics')!
    const statement = root.querySelector<HTMLElement>('.statement-lines')!
    const lines = [...statement.children] as HTMLElement[]
    const story = root.querySelector<HTMLElement>('#start')!
    const rail = root.querySelector<HTMLElement>('.story-track i')!
    const panel = root.querySelector<HTMLElement>('[data-tilt]')!
    const cta = root.querySelector<HTMLElement>('#begin')!
    const invitation = cta.querySelector('h2')!
    const wordmark = root.querySelector<HTMLElement>('.portal-wordmark')!
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const motion = { hero: 0, morph: 0, morphIn: 0, cta: 0, dirty: true, visible: true, x: 0, y: 0, size: 0 }
    let frame = 0
    let previousStage = -1
    const update = () => {
      frame = 0
      const vh = innerHeight
      const box = spot.getBoundingClientRect()
      const heroBox = hero.getBoundingClientRect()
      const intro = statement.getBoundingClientRect()
      const { top, height } = story.getBoundingClientRect()
      const end = cta.getBoundingClientRect().top
      const panelTop = panel.parentElement!.getBoundingClientRect().top
      const footer = wordmark.parentElement!.getBoundingClientRect()
      const progress = limit(-top / Math.max(1, height - vh))
      motion.hero = limit(scrollY / Math.max(vh, top + scrollY - vh * .7))
      motion.morphIn = limit(1 - top / vh)
      motion.morph = limit((progress - .14) / .28) + limit((progress - .58) / .28)
      motion.cta = limit((vh - end) / (vh * .85))
      motion.dirty = true
      motion.visible = top + height >= -100 || end < vh + 100
      motion.x = box.left + box.width / 2
      motion.y = box.top + scrollY + box.height / 2
      motion.size = Math.min(box.width, box.height * 1.6)
      const current = Math.round(motion.morph)
      if (current !== previousStage) {
        previousStage = current
        stage(current)
      }
      rail.style.transform = 'scaleX(' + progress + ')'
      // Let small screens finish reading the hero before starting its exit.
      const fade = reduced.matches ? 0 : limit((vh - heroBox.bottom) / (vh * .85))
      const fadeStats = reduced.matches ? 0 : limit((vh * .45 - heroBox.bottom) / (vh * .45))
      copy.style.opacity = String(1 - fade)
      copy.style.translate = '0 ' + (-18 * fade) + '%'
      metrics.style.opacity = String(1 - fadeStats)
      metrics.style.translate = '0 ' + (-40 * fadeStats) + 'px'
      invitation.style.scale = reduced.matches ? '' : String(.92 + .08 * motion.cta)
      const wipe = reduced.matches ? 1 : limit((vh * .82 - intro.top) / (vh * .4 + intro.height))
      lines.forEach((line, i) => {
        line.style.backgroundPositionX = 100 * (1 - limit(wipe * lines.length - i)) + '%'
      })
      const tilt = reduced.matches ? 0 : limit((panelTop / vh - .25) / .7)
      panel.style.transform = tilt ? 'rotateX(' + 32 * tilt + 'deg) translateY(' + 60 * tilt + 'px) scale(' + (1 - .14 * tilt) + ')' : ''
      const lift = reduced.matches ? 0 : limit((footer.bottom - vh) / footer.height)
      wordmark.style.transform = 'translateY(' + lift * 40 + '%)'
      wordmark.style.opacity = String(1 - lift)
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
    const resize = new ResizeObserver(schedule)
    for (const el of [spot, root, story]) resize.observe(el)
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    reduced.addEventListener('change', schedule)
    update()

    const entrances = new IntersectionObserver(entries => {
      let index = 0
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        entrances.unobserve(entry.target)
        if (!reduced.matches && entry.target.animate) {
          entry.target.animate([
            { opacity: 0, translate: '0 34px' },
            { opacity: 1, translate: '0 0' },
          ], { duration: 790, delay: Math.min(index++, 4) * 65, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' })
        }
      }
    }, { rootMargin: '0px 0px -22px' })
    root.querySelectorAll('[data-reveal]').forEach(el => entrances.observe(el))
    const pointer = new AbortController()
    if (matchMedia('(pointer: fine)').matches) {
      // Delegate to include the pricing buttons rendered after the catalogue loads.
      document.addEventListener('pointermove', event => {
        if (reduced.matches || event.pointerType !== 'mouse') return
        const button = (event.target as Element).closest<HTMLElement>('.ember-button')
        if (!button) return
        const rect = button.getBoundingClientRect()
        const dx = event.clientX - rect.left - rect.width / 2
        const dy = event.clientY - rect.top - rect.height / 2
        button.style.translate = dx * .09 + 'px ' + dy * .18 + 'px'
      }, { signal: pointer.signal })
      document.addEventListener('pointerout', event => {
        const button = (event.target as Element).closest<HTMLElement>('.ember-button')
        if (button && !button.contains(event.relatedTarget as Node | null)) button.style.translate = ''
      }, { signal: pointer.signal })
    }

    let cleanup: (() => void) | undefined
    let alive = true
    if (canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance', stencil: false })) {
      import('./scene.js').then(({ mountScene }) => {
        if (alive) cleanup = mountScene(canvas, motion)
      }).catch(() => canvas.classList.remove('ready'))
    }
    return () => {
      alive = false
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      reduced.removeEventListener('change', schedule)
      resize.disconnect()
      entrances.disconnect()
      pointer.abort()
      cleanup?.()
    }
  }, [stage])
  return <canvas className="lumen-world" aria-hidden ref={ref}/>
}
