import Dashboard from "@/components/dashboard"
import Navbar from "@/components/navbar"

export default function Home() {
  return (
    <div className="min-h-screen bg-[#F5F6F8] text-[15px] leading-normal text-[#0F1B33] tabular-nums">
      <Navbar/>
      <Dashboard/>
    </div>
  )
}
