import { useState, useEffect, useRef } from 'react'
import './App.css'

// ===== Cấu hình chung =====
const SO_DIEM = 40          // Số lần đo giữ lại trên biểu đồ
const CHU_KY = 2000         // Arduino gửi dữ liệu mỗi 2 giây
const KHOA_LUU = 'smartclass-nguong'

// Giống các số #define trong code Arduino
const NGUONG_MAC_DINH = { amThap: 40, amCao: 70, co2Tot: 1000, co2Xau: 1500 }

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const gio = (ms) =>
  new Date(ms).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function docNguong() {
  try {
    const s = localStorage.getItem(KHOA_LUU)
    if (s) return { ...NGUONG_MAC_DINH, ...JSON.parse(s) }
  } catch { /* bỏ qua */ }
  return NGUONG_MAC_DINH
}
function luuNguong(n) {
  try { localStorage.setItem(KHOA_LUU, JSON.stringify(n)) } catch { /* bỏ qua */ }
}
function chuanHoa(n) {
  const kq = {}
  for (const k of Object.keys(NGUONG_MAC_DINH)) {
    const v = n[k]
    kq[k] = v !== '' && Number.isFinite(Number(v)) ? Number(v) : NGUONG_MAC_DINH[k]
  }
  return kq
}

// ===== Đánh giá (giống logic trên Arduino) =====
function danhGiaNhiet(t) {
  if (t < 18) return { muc: 2, nhan: 'Quá lạnh', huong: 'thap' }
  if (t < 22) return { muc: 1, nhan: 'Hơi lạnh', huong: 'thap' }
  if (t <= 31) return { muc: 0, nhan: 'Dễ chịu', huong: '' }
  if (t <= 35) return { muc: 1, nhan: 'Hơi nóng', huong: 'cao' }
  return { muc: 2, nhan: 'Quá nóng', huong: 'cao' }
}
function danhGiaAm(h, n) {
  if (h < n.amThap - 10) return { muc: 2, nhan: 'Quá khô', huong: 'thap' }
  if (h < n.amThap) return { muc: 1, nhan: 'Hơi khô', huong: 'thap' }
  if (h <= n.amCao) return { muc: 0, nhan: 'Vừa phải', huong: '' }
  if (h <= n.amCao + 10) return { muc: 1, nhan: 'Hơi ẩm', huong: 'cao' }
  return { muc: 2, nhan: 'Quá ẩm', huong: 'cao' }
}
function danhGiaCO2(c, n) {
  if (c < n.co2Tot) return { muc: 0, nhan: 'Trong lành', huong: '' }
  if (c <= n.co2Xau) return { muc: 1, nhan: 'Ngột ngạt', huong: 'cao' }
  return { muc: 2, nhan: 'Không khí xấu', huong: 'cao' }
}

function cauHinh(n) {
  return {
    t: {
      ten: 'Nhiệt độ', donVi: '°C', min: 10, max: 45, padToiThieu: 1,
      so: (v) => v.toFixed(1),
      vung: [[10, 18, 2], [18, 22, 1], [22, 31, 0], [31, 35, 1], [35, 45, 2]],
      ghiChu: 'Dễ chịu: 22–31 °C',
    },
    h: {
      ten: 'Độ ẩm', donVi: '%', min: 0, max: 100, padToiThieu: 4,
      so: (v) => Math.round(v),
      vung: [[0, n.amThap - 10, 2], [n.amThap - 10, n.amThap, 1], [n.amThap, n.amCao, 0],
        [n.amCao, n.amCao + 10, 1], [n.amCao + 10, 100, 2]],
      ghiChu: `Vừa phải: ${n.amThap}–${n.amCao} %`,
    },
    co2: {
      ten: 'CO₂ (MQ-135)', donVi: 'ppm', min: 300, max: 5000, padToiThieu: 120,
      so: (v) => Math.round(v).toLocaleString('vi-VN'),
      vung: [[300, n.co2Tot, 0], [n.co2Tot, n.co2Xau, 1], [n.co2Xau, 5000, 2]],
      ghiChu: `Trong lành: dưới ${n.co2Tot.toLocaleString('vi-VN')} ppm`,
    },
  }
}

function loiKhuyen(t, am, co2) {
  const ds = []
  if (co2.muc >= 1) ds.push('Mở cửa sổ và cửa ra vào ít nhất 5–10 phút để đẩy CO₂ ra ngoài.')
  if (co2.muc === 2) ds.push('Giờ ra chơi nên cho cả lớp ra ngoài, không ngồi lại trong phòng kín.')
  if (am.huong === 'cao') ds.push('Bật quạt cho không khí lưu thông, cất sách vở vào tủ kín để tránh ẩm mốc.')
  if (am.huong === 'thap') ds.push('Đặt thêm chậu cây xanh hoặc khay nước, nhắc các bạn uống nước.')
  if (t.huong === 'cao') ds.push('Kéo rèm che nắng và bật quạt trần.')
  if (t.huong === 'thap') ds.push('Đóng bớt cửa ở phía gió lùa, mặc thêm áo ấm.')
  if (!ds.length) ds.push('Mọi chỉ số đều tốt. Giữ thói quen mở cửa sổ vào giờ ra chơi nhé.')
  return ds
}

// ===== Đọc dữ liệu Arduino =====
// Arduino gửi: "NhietDo:28.70 DoAm:72.00 KhongKhi:650"
function phanTich(dong) {
  const t = dong.match(/NhietDo:\s*(-?[\d.]+)/i)
  const h = dong.match(/DoAm:\s*([\d.]+)/i)
  const k = dong.match(/(?:KhongKhi|CO2):\s*([\d.]+)/i)
  if (!t || !h || !k) return null
  return { t: Number(t[1]), h: Number(h[1]), co2: Number(k[1]) }
}

// ===== Mô phỏng một lớp học =====
function buocMoPhong(p, cuaMo) {
  const nhieu = () => Math.random() - 0.5
  return {
    t: clamp(p.t + ((cuaMo ? 29.2 : 30.8) - p.t) * 0.04 + nhieu() * 0.15, 15, 40),
    h: clamp(p.h + ((cuaMo ? 66 : 77) - p.h) * 0.04 + nhieu() * 0.8, 20, 98),
    co2: Math.max(400, p.co2 + ((cuaMo ? 520 : 1900) - p.co2) * (cuaMo ? 0.12 : 0.025) + nhieu() * 30),
  }
}
function taoLichSuMau() {
  const bay = Date.now()
  let p = { t: 29.6, h: 72, co2: 700 }
  const ls = []
  for (let i = SO_DIEM - 1; i >= 0; i--) {
    p = buocMoPhong(p, false)
    ls.push({ ...p, luc: bay - i * CHU_KY })
  }
  return ls
}

// ===== Thành phần giao diện =====
function LogoLa() {
  return (
    <svg viewBox="0 0 40 40" className="logo" aria-hidden="true">
      <path d="M6 20 L20 8 L34 20" className="logo-mai" />
      <rect x="10" y="19" width="20" height="15" rx="2" className="logo-nha" />
      <path d="M20 30 C14 28 13 22 18 18 C22 15 27 16 28 15 C28 22 26 29 20 30 Z" className="logo-la" />
    </svg>
  )
}

function MatCuoi({ muc }) {
  const mieng = muc === 0 ? 'M15 28 Q24 36 33 28' : muc === 1 ? 'M15 30 L33 30' : 'M15 33 Q24 25 33 33'
  return (
    <svg viewBox="0 0 48 48" className="mat" aria-hidden="true">
      <circle cx="24" cy="24" r="21" className="mat-mat-ngoai" />
      <circle cx="17" cy="19" r="2.8" className="mat-mat" />
      <circle cx="31" cy="19" r="2.8" className="mat-mat" />
      <path d={mieng} className="mat-mieng" />
    </svg>
  )
}

function Thuoc({ cfg, giaTri }) {
  const pct = (v) => ((clamp(v, cfg.min, cfg.max) - cfg.min) / (cfg.max - cfg.min)) * 100
  return (
    <div className="thuoc" aria-hidden="true">
      <div className="thuoc-ray">
        {cfg.vung.map(([a, b, m], i) => (
          <span key={i} className={`thuoc-doan muc-${m}`}
            style={{ left: pct(a) + '%', width: Math.max(0, pct(b) - pct(a)) + '%' }} />
        ))}
      </div>
      {giaTri != null && <span className="thuoc-kim" style={{ left: pct(giaTri) + '%' }} />}
    </div>
  )
}

function TheChiSo({ cfg, giaTri, danhGia }) {
  return (
    <article className={`the ${danhGia ? 'muc-' + danhGia.muc : ''}`}>
      <div className="the-dau">
        <h3>{cfg.ten}</h3>
        {danhGia && <span className="chip"><i />{danhGia.nhan}</span>}
      </div>
      <p className="the-so">
        {giaTri != null ? cfg.so(giaTri) : '--'}
        <span className="the-donvi">{cfg.donVi}</span>
      </p>
      <Thuoc cfg={cfg} giaTri={giaTri} />
      <p className="the-ghichu">{cfg.ghiChu}</p>
    </article>
  )
}

function buocDep(x) {
  const p = Math.pow(10, Math.floor(Math.log10(x)))
  const m = x / p
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p
}

function BieuDo({ diem, khoa, cfg }) {
  // Đo bề rộng khung để chữ trên biểu đồ luôn rõ, dù là điện thoại hay laptop
  const khungRef = useRef(null)
  const [rong, setRong] = useState(640)
  useEffect(() => {
    const el = khungRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setRong(Math.max(280, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return <div ref={khungRef} className="bd-khung"><VeBieuDo diem={diem} khoa={khoa} cfg={cfg} W={rong} /></div>
}

function VeBieuDo({ diem, khoa, cfg, W }) {
  const H = W < 500 ? 210 : 250, L = 48, R = 14, T = 14, B = 30
  if (diem.length < 2) {
    return <div className="bd-trong">Đang chờ dữ liệu từ mô hình…</div>
  }
  const vals = diem.map((d) => d[khoa])
  let lo = Math.min(...vals), hi = Math.max(...vals)
  const pad = Math.max((hi - lo) * 0.25, cfg.padToiThieu)
  lo -= pad; hi += pad
  const step = buocDep((hi - lo) / 4)
  lo = Math.max(cfg.min, Math.floor(lo / step) * step)
  hi = Math.min(cfg.max, Math.ceil(hi / step) * step)
  if (hi <= lo) hi = lo + step

  const cuoi = vals.length - 1
  const x = (i) => L + (i * (W - L - R)) / cuoi
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B)
  const ticks = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(v)

  const duong = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  const vungDuoi = `${duong} L${x(cuoi).toFixed(1)},${H - B} L${L},${H - B} Z`
  const nhanX = W < 420 ? [0, cuoi] : [0, Math.floor(cuoi / 2), cuoi]

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="bd" role="img"
      aria-label={`Biểu đồ ${cfg.ten}, mới nhất ${cfg.so(vals[cuoi])} ${cfg.donVi}`}>
      <defs>
        <linearGradient id={`gr-${khoa}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--accent)', stopOpacity: 0.26 }} />
          <stop offset="1" style={{ stopColor: 'var(--accent)', stopOpacity: 0 }} />
        </linearGradient>
        <clipPath id="bd-khung"><rect x={L} y={T} width={W - L - R} height={H - T - B} /></clipPath>
      </defs>
      <g clipPath="url(#bd-khung)">
        {cfg.vung.filter((z) => z[2] > 0).map(([a, b, m], i) => {
          const y1 = y(Math.min(b, hi)), y2 = y(Math.max(a, lo))
          return <rect key={i} x={L} width={W - L - R} y={y1} height={Math.max(0, y2 - y1)} className={`bd-vung muc-${m}`} />
        })}
      </g>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="bd-luoi" />
          <text x={L - 8} y={y(v) + 4} textAnchor="end" className="bd-chu">{cfg.so(v)}</text>
        </g>
      ))}
      <path d={vungDuoi} fill={`url(#gr-${khoa})`} />
      <path d={duong} className="bd-duong" />
      <circle cx={x(cuoi)} cy={y(vals[cuoi])} r="5" className="bd-diem" />
      {nhanX.map((i, j) => (
        <text key={i} x={x(i)} y={H - 8} className="bd-chu"
          textAnchor={j === 0 ? 'start' : j === nhanX.length - 1 ? 'end' : 'middle'}>
          {gio(diem[i].luc)}
        </text>
      ))}
    </svg>
  )
}

// ===== Ứng dụng chính =====
const TIEU_DE = ['Lớp học đang thoải mái', 'Cần chú ý', 'Cần xử lý ngay']

export default function App() {
  const [nguongNhap, setNguongNhap] = useState(docNguong)
  const [lichSu, setLichSu] = useState(taoLichSuMau)
  const [cheDo, setCheDo] = useState('mophong') // 'mophong' | 'usb'
  const [cuaMo, setCuaMo] = useState(false)
  const [chiSo, setChiSo] = useState('co2')
  const [loi, setLoi] = useState('')
  const readerRef = useRef(null)
  const cuaMoRef = useRef(cuaMo)
  cuaMoRef.current = cuaMo

  const nguong = chuanHoa(nguongNhap)
  const cfg = cauHinh(nguong)

  useEffect(() => { luuNguong(nguongNhap) }, [nguongNhap])

  // Chế độ mô phỏng: tạo số liệu mới mỗi 2 giây
  useEffect(() => {
    if (cheDo !== 'mophong') return
    const id = setInterval(() => {
      setLichSu((ls) => {
        const p = ls[ls.length - 1] || { t: 29.6, h: 72, co2: 700 }
        return [...ls, { ...buocMoPhong(p, cuaMoRef.current), luc: Date.now() }].slice(-SO_DIEM)
      })
    }, CHU_KY)
    return () => clearInterval(id)
  }, [cheDo])

  // Kết nối Arduino qua cáp USB (Web Serial, chạy trên Chrome/Edge máy tính)
  async function ketNoi() {
    setLoi('')
    if (!('serial' in navigator)) {
      setLoi('Trình duyệt này chưa hỗ trợ kết nối USB. Hãy mở trang bằng Chrome hoặc Edge trên laptop. Muốn xem trên điện thoại, cần nâng cấp mô hình lên ESP32 để gửi dữ liệu qua WiFi.')
      return
    }
    let port
    try {
      port = await navigator.serial.requestPort()
      await port.open({ baudRate: 9600 })
    } catch (e) {
      if (e.name !== 'NotFoundError') {
        setLoi(`Không mở được cổng USB (${e.message}). Hãy tắt Serial Monitor trong Arduino IDE rồi thử lại.`)
      }
      return
    }
    setCheDo('usb')
    setLichSu([])
    const decoder = new TextDecoderStream()
    const dongOng = port.readable.pipeTo(decoder.writable).catch(() => {})
    const reader = decoder.readable.getReader()
    readerRef.current = reader
    let dem = ''
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        dem += value
        const dong = dem.split('\n')
        dem = dong.pop()
        for (const d of dong) {
          const so = phanTich(d)
          if (so) setLichSu((ls) => [...ls, { ...so, luc: Date.now() }].slice(-SO_DIEM))
        }
      }
    } catch {
      setLoi('Mất kết nối với mô hình. Kiểm tra lại cáp USB.')
    } finally {
      reader.releaseLock()
      await dongOng
      try { await port.close() } catch { /* bỏ qua */ }
      readerRef.current = null
      setCheDo('mophong')
    }
  }

  async function ngatKetNoi() {
    try { await readerRef.current?.cancel() } catch { /* bỏ qua */ }
  }

  const moiNhat = lichSu[lichSu.length - 1]
  const dgT = moiNhat && danhGiaNhiet(moiNhat.t)
  const dgH = moiNhat && danhGiaAm(moiNhat.h, nguong)
  const dgC = moiNhat && danhGiaCO2(moiNhat.co2, nguong)
  const tong = moiNhat ? Math.max(dgH.muc, dgC.muc) : null

  let lyDo = 'Cắm cáp USB và bật mô hình. Số liệu sẽ hiện ra sau vài giây.'
  if (moiNhat) {
    if (tong === 0) lyDo = 'Không khí trong lành, độ ẩm vừa phải. Học tốt nhé!'
    else {
      const ds = []
      if (dgC.muc) ds.push(`CO₂ ${cfg.co2.so(moiNhat.co2)} ppm, ${dgC.nhan.toLowerCase()}`)
      if (dgH.muc) ds.push(`độ ẩm ${cfg.h.so(moiNhat.h)}%, ${dgH.nhan.toLowerCase()}`)
      lyDo = ds.join(' · ')
      lyDo = lyDo.charAt(0).toUpperCase() + lyDo.slice(1) + '.'
    }
  }

  const doiNguong = (k) => (e) => setNguongNhap((n) => ({ ...n, [k]: e.target.value }))

  return (
    <div className="trang">
      <header className="dau">
        <div className="thuong-hieu">
          <LogoLa />
          <div>
            <p className="ten">SMARTCLASS</p>
            <p className="khau-hieu">Giám sát môi trường lớp học</p>
          </div>
        </div>
        <div className="ket-noi">
          <span className={`trang-thai ${cheDo}`}>
            <i />{cheDo === 'usb' ? 'Đang nhận dữ liệu từ mô hình' : 'Dữ liệu mô phỏng'}
          </span>
          {cheDo === 'usb'
            ? <button className="nut phu" onClick={ngatKetNoi}>Ngắt kết nối</button>
            : <button className="nut chinh" onClick={ketNoi}>Kết nối mô hình (USB)</button>}
        </div>
      </header>

      {loi && <p className="loi" role="alert">{loi}</p>}

      <section className={`bang-tin ${tong != null ? 'muc-' + tong : 'cho'}`} aria-live="polite">
        <MatCuoi muc={tong ?? 1} />
        <div className="bang-tin-chu">
          <h1>{tong != null ? TIEU_DE[tong] : 'Đang chờ dữ liệu'}</h1>
          <p>{lyDo}</p>
        </div>
        {moiNhat && <p className="cap-nhat">Cập nhật lúc<br /><b>{gio(moiNhat.luc)}</b></p>}
      </section>

      <section className="the-luoi" aria-label="Chỉ số hiện tại">
        <TheChiSo cfg={cfg.t} giaTri={moiNhat?.t} danhGia={dgT} />
        <TheChiSo cfg={cfg.h} giaTri={moiNhat?.h} danhGia={dgH} />
        <TheChiSo cfg={cfg.co2} giaTri={moiNhat?.co2} danhGia={dgC} />
      </section>

      <div className="giua">
        <section className="khoi">
          <div className="khoi-dau">
            <h2>Diễn biến 80 giây gần nhất</h2>
            <div className="tab" role="tablist" aria-label="Chọn chỉ số">
              {[['co2', 'CO₂'], ['h', 'Độ ẩm'], ['t', 'Nhiệt độ']].map(([k, ten]) => (
                <button key={k} role="tab" aria-selected={chiSo === k}
                  className={chiSo === k ? 'chon' : ''} onClick={() => setChiSo(k)}>{ten}</button>
              ))}
            </div>
          </div>
          <BieuDo diem={lichSu} khoa={chiSo} cfg={cfg[chiSo]} />
          <p className="chu-thich">
            <span className="o muc-1" /> Vùng cần chú ý <span className="o muc-2" /> Vùng nguy hiểm · đơn vị: {cfg[chiSo].donVi}
          </p>
        </section>

        <div className="cot-phai">
          <section className="khoi">
            <h2>Lời khuyên cho lớp</h2>
            <ul className="loi-khuyen">
              {(moiNhat ? loiKhuyen(dgT, dgH, dgC) : ['Chưa có số liệu.']).map((s) => <li key={s}>{s}</li>)}
            </ul>
          </section>

          {cheDo === 'mophong' && (
            <section className="khoi mo-phong">
              <h2>Thử nghiệm mô phỏng</h2>
              <p>Giả lập lớp học 40 học sinh. Đóng cửa thì CO₂ tăng dần, mở cửa thì CO₂ giảm nhanh.</p>
              <button className={`cong-tac ${cuaMo ? 'bat' : ''}`} role="switch" aria-checked={cuaMo}
                onClick={() => setCuaMo((v) => !v)}>
                <span className="cong-tac-ray"><span className="cong-tac-nut" /></span>
                Cửa sổ: {cuaMo ? 'đang mở' : 'đang đóng'}
              </button>
            </section>
          )}
        </div>
      </div>

      <div className="duoi">
        <section className="khoi">
          <h2>Ngưỡng cảnh báo</h2>
          <p className="phu-de">Đặt giống các số <code>#define</code> trong code Arduino để đèn trên mô hình và web báo giống nhau.</p>
          <div className="o-nhap">
            {[
              ['amThap', 'Độ ẩm thấp nhất (%)'],
              ['amCao', 'Độ ẩm cao nhất (%)'],
              ['co2Tot', 'CO₂ bắt đầu ngột ngạt (ppm)'],
              ['co2Xau', 'CO₂ không khí xấu (ppm)'],
            ].map(([k, nhan]) => (
              <label key={k} htmlFor={k}>
                <span>{nhan}</span>
                <input id={k} type="number" inputMode="numeric" value={nguongNhap[k]} onChange={doiNguong(k)} />
              </label>
            ))}
          </div>
          <button className="nut phu nho" onClick={() => setNguongNhap(NGUONG_MAC_DINH)}>Khôi phục mặc định</button>
        </section>

        <section className="khoi">
          <h2>Cách kết nối mô hình thật</h2>
          <ol className="buoc">
            <li>Nạp code SMARTCLASS vào Arduino. Code phải có dòng <code>Serial.print</code> gửi <code>NhietDo</code>, <code>DoAm</code>, <code>KhongKhi</code>.</li>
            <li>Cắm cáp USB từ Arduino vào laptop. <b>Tắt Serial Monitor</b> trong Arduino IDE, vì mỗi lúc chỉ một chương trình được mở cổng.</li>
            <li>Mở trang này bằng <b>Chrome</b> hoặc <b>Edge</b>, bấm <b>Kết nối mô hình (USB)</b> và chọn cổng của Arduino.</li>
            <li>Muốn xem trên điện thoại: mở web trên laptop rồi chiếu lên, hoặc nâng cấp mô hình lên ESP32 để gửi dữ liệu qua WiFi.</li>
          </ol>
        </section>
      </div>

      <footer className="chan">SMARTCLASS · Học thông minh, sống xanh hơn</footer>
    </div>
  )
}
