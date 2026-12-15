import { Banknote, CreditCard, FlaskConical, Wallet } from 'lucide-react'
import type { PaymentMethod } from './types'

type Method = { type: string; name: string; provider?: PaymentMethod['provider'] }

function paymentKind({ type, name, provider }: Method) {
  const channel = type.toLowerCase()
  const label = (channel + ' ' + name).toLowerCase().replace(/[ _-]/g, '')
  if (channel === 'balance' || /余额支付|餘額支付|walletbalance/.test(label)) return 'balance'
  if (channel === 'demo' || /演示支付|demopayment/.test(label)) return 'demo'
  if (provider === 'stripe' || label.includes('stripe')) return 'stripe'
  if (label.includes('creem')) return 'creem'
  if (channel === 'ali' || /支付宝|支付寶|alipay|zfb/.test(label)) return 'alipay'
  if (channel === 'wx' || /微信|wxpay|wechat|weixin|wepay/.test(label)) return 'wechat'
  // Waffo can expose named subchannels under types such as "waffo:0".
  if (/银行|銀行|银联|銀聯|信用卡|借记卡|借記卡|网银|網銀|card|bank|visa|unionpay/.test(label)) return 'card'
  if (provider?.startsWith('waffo') || label.includes('waffo')) return 'waffo'
  return 'other'
}

const icon = { 'aria-hidden': true, focusable: false, className: 'shrink-0', width: 18, height: 18 } as const

export function PaymentIcon(method: Method) {
  switch (paymentKind(method)) {
    case 'alipay':
      return <svg {...icon} viewBox="0 0 24 24" fill="white">
        <rect width="24" height="24" rx="5" fill="#1677ff" />
        <path d="M10.2 3h3v3h6.1v1.4h-6.1v2.2h5a20.8 20.8 0 0 1-2.8 6.1c2.9 1.1 5.9 1.9 8.6 2.5v.8a5 5 0 0 1-.6 2.4c-3.2-1.2-6.4-2.7-9.5-4.1-1.9 2.1-4.2 3.4-7.1 3.4-3 0-5-1.7-5-4 0-2.4 2.3-4 5.1-4 2.3 0 4.5.8 6.8 1.9a16.3 16.3 0 0 0 1.6-3.7H5.4V9.6h4.8V7.4H4.3V6h5.9zM6.7 14.3c-2 0-3.4 1-3.4 2.3 0 1.5 1.4 2.4 3.5 2.4 2 0 3.8-1.1 5.2-2.6-2.2-1.2-4-2.1-5.3-2.1" fillRule="evenodd" />
      </svg>
    case 'wechat':
      return <svg {...icon} viewBox="0 0 24 24" fill="#07b961">
        <path d="M12 1.8c6.4 0 11.6 4.3 11.6 9.6S18.4 21 12 21c-1.4 0-2.7-.2-4-.6l-3.3 1.9c-.5.3-.8 0-.7-.5l.8-3.1A9 9 0 0 1 .4 11.4C.4 6.1 5.6 1.8 12 1.8Z" />
        <path d="m5.4 9.1 4.8 2.1L21.8 5l.8.9-11 9.5a1.4 1.4 0 0 1-2.1-.2L5 9.8q-.6-.8.4-.7" fill="white" />
      </svg>
    case 'stripe':
      return <svg {...icon} viewBox="0 0 24 24">
        <rect width="24" height="24" rx="5" fill="#635bff" />
        <path fill="white" d="M10.6 9.2c0-.7.6-1 1.6-1 1.4 0 3.2.5 4.6 1.2V5.6c-1.5-.6-3-.9-4.6-.9-3.7 0-6.1 1.9-6.1 5 0 4.8 6.8 4 6.8 6 0 .7-.7 1-1.8 1-1.5 0-3.5-.6-5-1.5v4c1.7.8 3.5 1.1 5.1 1.1 3.8 0 6.3-1.8 6.3-5 .1-5.2-6.9-4.3-6.9-6.1" />
      </svg>
    case 'waffo':
      return <svg {...icon} viewBox="0 0 24 24">
        <rect width="24" height="24" rx="5" fill="#166460" />
        <path fill="#c9ffb7" d="M2.6 6h3.7L9 14.4 11.2 8h2.9l2.1 6.4L18.6 6h3l-4 12H14l-1.6-5.2-1.8 5.2H7z" />
      </svg>
    case 'creem':
      return <svg {...icon} viewBox="0 0 24 24">
        <rect width="24" height="24" rx="5" fill="#ff764d" />
        <path fill="white" d="M19.5 8.7a8 8 0 1 0 0 6.6l-3.7-1.6a4 4 0 1 1 0-3.4Z" />
      </svg>
    case 'balance': return <Wallet {...icon} color="var(--color-brand)" />
    case 'demo': return <FlaskConical {...icon} color="var(--color-brand)" />
    case 'card': return <CreditCard {...icon} />
    default: return <Banknote {...icon} />
  }
}
