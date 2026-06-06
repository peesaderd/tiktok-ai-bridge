# Business OS — Blueprint ระบบ

## ภาพรวม
Business OS คือ All-in-One Business Platform สำหรับธุรกิจ SMEs — ให้บริการระบบต่างๆ ผ่านเว็บเดียว ลูกค้าสมัครสมาชิกแล้วใช้งานได้ทันที

## Architecture

```
┌─────────────────────────────────────────────────┐
│                   Frontend                       │
│         React SPA → http://89.167.82.205/        │
│                                                   │
│  ┌──────┐ ┌──────┐ ┌──────┐ ┌────────┐ ┌──────┐ │
│  │Auth  │ │Dashboard│ │Chat  │ │Design  │ │Social│ │
│  │Login │ │Overview │ │AI     │ │Open    │ │Post  │ │
│  │Register││Stats    │ │Chat   │ │Design  │ │Mgr   │ │
│  └──────┘ └──────┘ └──────┘ └────────┘ └──────┘ │
│  ┌──────┐ ┌──────┐ ┌──────┐ ┌────────┐ ┌──────┐ │
│  │Image │ │Video │ │Booking│ │POS    │ │Queue │ │
│  │Gen   │ │Gen   │ │System │  │System  │ │Kiosk │ │
│  └──────┘ └──────┘ └──────┘ └────────┘ └──────┘ │
│  ┌──────┐ ┌──────┐ ┌──────┐ ┌────────┐         │
│  │Website│ │Payment│ │Profile│ │Billing │         │
│  │Builder│ │Mgr   │ │Settings│ │Subs   │         │
│  └──────┘ └──────┘ └──────┘ └────────┘         │
└──────────────────┬──────────────────────────────┘
                   │
            Gateway (port 8088)
         JWT Auth + API Key routing
                   │
     ┌─────────────┼─────────────┐
     │             │             │
  ┌──▼──┐     ┌───▼───┐     ┌──▼──┐
  │Auth  │     │Service │     │Open  │
  │Module│     │APIs    │     │Design│
  │:52638│     │:8xxx   │     │:7456 │
  └──────┘     └───────┘     └──────┘
```

## Services

| Service | Port | API Path | Status |
|---------|------|----------|--------|
| AI Chat | 8108 | /api/chat | ✅ |
| AI Image Gen | 8110 | /api/image | ✅ |
| AI Video Gen | 8116 | /api/video | ✅ |
| Social Auto Post | 8112 | /api/social | ✅ |
| Queue Kiosk | 8113 | /api/queue | ✅ |
| POS System | 8114 | /api/pos | ✅ |
| Booking System | 8115 | /api/booking | ✅ |
| Website Builder | 8120 | /api/website | ✅ |
| WordPress | 8109 | /api/wordpress | ✅ |
| WPilot Engine | 8118 | /api/wpilot | ✅ |
| Payment | 8122 | /api/payment | ✅ |
| Open Design AI | 7456 | /api/design | ✅ |

## Business OS Frontend → ต้องทำ

### 1. Auth System (Login / Register)
- Register: Name, Email, Password, Business Name
- Login: Email + Password → JWT token
- localStorage เก็บ token
- axios interceptor ส่ง Authorization header
- Route guard → ถ้าไม่มี token redirect ไป Login

### 2. Dashboard หลัก
- **Sidebar**: OS-style taskbar/ dock
  - Logo + Business OS
  - Dashboard
  - AI Tools (Chat, Design, Image, Video)
  - Business Tools (Social, Queue, POS, Booking, Website)
  - System (WordPress, WPilot)
  - Finance (Payment, Billing)
  - Settings (Profile, Subscription)
- **Header**: User avatar, notifications, search
- **Main Content**:
  - Stats cards (ยอดใช้บริการ, จำนวน order, ฯลฯ)
  - Quick actions (สร้างโพสต์, สร้างรูป, แชท)
  - Service grid พร้อมสถานะ + shortcut

### 3. หน้า Service — ใช้ได้จริง

#### AI Chat (`/app/chat`)
- Full chat interface
- เลือก model (opencode/deepseek-v4-flash, ฯลฯ)
- ส่งข้อความ → API → แสดง response
- History แชท

#### Open Design (`/app/design`)
- iframe หรือ redirect ไปยัง Open Design Web UI (`:7456`)
- หรือ custom UI สำหรับสร้าง design

#### Image Gen (`/app/image`)
- Prompt input
- Select model/style
- Generate → แสดง + download

#### Video Gen (`/app/video`)
- Prompt input
- Select model
- Generate → แสดงผล

#### Social Auto Post (`/app/social`)
- เชื่อมต่อ platform (Facebook, IG, TikTok, Line)
- สร้างโพสต์
- ตั้งเวลาโพสต์
- ดูประวัติโพสต์

#### Queue Kiosk (`/app/queue`)
- จัดการคิวร้าน
- เพิ่มลูกค้า
- เรียกคิว
- สถิติคิว

#### POS System (`/app/pos`)
- หน้ารับออเดอร์
- ตะกร้าสินค้า
- ประวัติการขาย
- รายงานยอดขาย

#### Booking System (`/app/booking`)
- ปฏิทินการจอง
- เพิ่ม/แก้ไขการจอง
- บริการต่างๆ
- สถานะการจอง

#### Website Builder (`/app/website`)
- สร้างเว็บไซต์ธุรกิจ
- เลือก template
- แก้ไขเนื้อหา
- Preview

#### WordPress (`/app/wordpress`)
- จัดการ WordPress site
- Dashboard stats
- โพสต์/หน้าใหม่

#### WPilot (`/app/wpilot`)
- AI auto content สำหรับ WordPress
- สร้างเนื้อหา
- ตั้งเวลา

#### Payment (`/app/payment`)
- เชื่อมต่อช่องทางรับเงิน
- ดูประวัติธุรกรรม
- สร้าง QR payment
- ตั้งค่า

#### Profile & Settings (`/app/settings`)
- แก้ไขโปรไฟล์
- เปลี่ยนรหัสผ่าน
- Subscription plan
- Billing history
- API keys

### 4. ธีม & Design
- **OS-style Design** — เหมือน macOS/Windows desktop
- Taskbar/ Dock ด้านล่าง
- Windows ที่เปิด-ปิดได้
- Glassmorphism + Neumorphism
- Dark/Light mode
- Responsive (mobile-first)
- ภาษาไทย + อังกฤษ

## Technical Stack

### Frontend
- React 18 + Vite
- Tailwind CSS v4
- React Router v6
- Zustand (state management)
- Axios (API calls)
- shadcn/ui components
- Lucide icons
- Recharts (charts)

### Backend (gateway)
- Node.js + Express
- JWT Auth
- http-proxy-middleware
- Rate limiting

## MVP — ทำอะไรก่อน?

### Phase 1: Auth + Dashboard + 3 Services
1. ✅ Auth Login/Register
2. ✅ Dashboard หลัก (OS-style)
3. ✅ AI Chat (ทำงานจริงกับ Open Design API)
4. ✅ Social Post (UI + API)
5. ✅ Image Gen (UI + API)

### Phase 2: Business Tools
6. Queue Kiosk
7. POS System  
8. Booking System
9. Payment

### Phase 3: Website & Content
10. Website Builder
11. WordPress + WPilot
12. Profile & Settings

## เริ่ม Phase 1 ทันที
