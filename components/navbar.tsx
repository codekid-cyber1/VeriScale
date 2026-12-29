'use client'
import { supabase } from "@/libs/supabase";
import { Home, Package, ReceiptText } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect } from "react";

const links = [
    { name: 'Today', href: '/#today', icon: Home },
    { name: 'Sales', href: '/#sales', icon: ReceiptText },
    { name: 'Stock', href: '/#stock', icon: Package },
]

export default function Navbar() {
    const router = useRouter();
    const [isLoggingOut, setIsLoggingOut] = useState(false);
    const [user, setUser] = useState<any>(null);
    const [authLoading, setAuthLoading] = useState(true);

    useEffect(() => {
        supabase.auth.getSession().then(({ data: { session } }) => {
            setUser(session?.user || null)
            setAuthLoading(false);
        })
        
        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
            setUser(session?.user || null)
        })
        
        return () => subscription.unsubscribe()
    }, [])

    async function handleAuthAction() {
        if (!user) {
            router.push('/login');
            return;
        }

        setIsLoggingOut(true);
        try {
            const { error } = await supabase.auth.signOut();
            if (error) throw error;
            router.push('/login');
        } catch (err: any) {
            console.error("Failed to log out:", err);
            alert("Error logging out: " + err.message);
            setIsLoggingOut(false);
        }
    }

    return (
        <>
            <header className="sticky top-0 z-40 border-b border-[#E1E5EC] bg-white">
                <div className="mx-auto flex h-16 max-w-[1200px] items-center gap-9 px-4 sm:px-6">
                    <Link href="/" className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 p-1.5">
                    <svg className="w-full h-full" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M7 8L15 24C15.4 24.8 16.6 24.8 17 24L25 8" stroke="url(#nav-vs-grad)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"/>
                        <circle cx="25" cy="8" r="2.2" fill="#38BDF8"/>
                        <defs>
                            <linearGradient id="nav-vs-grad" x1="7" y1="24" x2="25" y2="8" gradientUnits="userSpaceOnUse">
                                <stop stopColor="#6366F1"/>
                                <stop offset="0.5" stopColor="#8B5CF6"/>
                                <stop offset="1" stopColor="#06B6D4"/>
                            </linearGradient>
                        </defs>
                    </svg>
                        </span>
                        <span className="text-lg font-semibold tracking-tight">veriScale</span>
                    </Link>

                    <nav aria-label="Main" className="hidden grow gap-1 md:flex">
                        {user && links.map(link => (
                            <a key={link.name} href={link.href} className="flex min-h-11 items-center rounded-lg px-3.5 text-[#46526A] hover:bg-[#EEF0FB] hover:text-[#3730A3]">{link.name}</a>
                        ))}
                    </nav>

                    {!authLoading && (
                        <button type="button" onClick={handleAuthAction} disabled={isLoggingOut} className="ml-auto min-h-11 cursor-pointer rounded-lg px-2 text-[#46526A] hover:text-[#0F1B33] disabled:cursor-wait disabled:opacity-60">
                            {isLoggingOut ? 'Logging out…' : user ? 'Log out' : 'Log in'}
                        </button>
                    )}
                </div>
            </header>

            {/* On phones the links sit at the bottom, within reach of a thumb */}
            {user && (
                <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 flex border-t border-[#E1E5EC] bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
                    {links.map(link => (
                        <a key={link.name} href={link.href} className="flex min-h-15 flex-1 flex-col items-center justify-center gap-0.5 text-sm text-[#46526A] active:text-[#3730A3]">
                            <link.icon className="h-5 w-5" aria-hidden="true" />
                            {link.name}
                        </a>
                    ))}
                </nav>
            )}
        </>
    )
}
