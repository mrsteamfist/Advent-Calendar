import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail, Sparkles } from "lucide-react";
import { useState } from "react";
import { AppLayout } from "./_shared/AppLayout";

const dashboardRoute = "/__mockup/preview/advent-calendar-flow/Dashboard";

function CalendarKeepsake() {
  return (
    <div aria-hidden="true" className="relative mx-auto h-[230px] w-[270px] sm:h-[270px] sm:w-[310px]">
      <div className="absolute left-[32px] top-[38px] h-[184px] w-[218px] rotate-[-8deg] rounded-[5px] border border-[#d9c8a9] bg-[#eee3ce] shadow-[0_18px_30px_rgba(58,65,44,0.12)]" />
      <div className="absolute left-[45px] top-[25px] h-[194px] w-[224px] rotate-[5deg] rounded-[5px] border border-[#d9c8a9] bg-[#f7eddc] shadow-[0_18px_36px_rgba(58,65,44,0.14)]">
        <div className="absolute inset-[10px] border border-[#dfcfb1]" />
        <div className="absolute inset-x-0 top-[24px] text-center font-serif text-[11px] uppercase tracking-[0.3em] text-[#9b7650]">
          a little each day
        </div>
        <div className="absolute left-[21px] right-[21px] top-[54px] grid grid-cols-4 gap-[7px]">
          {["01", "02", "03", "04", "05", "06", "07", "08"].map((day, index) => (
            <span
              key={day}
              className={`grid h-[35px] place-items-center rounded-[2px] border border-[#d7c4a2] font-serif text-[12px] ${
                index === 3 ? "bg-[#b45153] text-[#fff8eb]" : "bg-[#f9f3e9] text-[#58715c]"
              }`}
            >
              {day}
            </span>
          ))}
        </div>
        <div className="absolute bottom-[24px] left-0 right-0 text-center font-serif text-[21px] tracking-[-0.04em] text-[#345c48]">
          My Advent Calendar
        </div>
      </div>
      <div className="absolute right-[23px] top-[16px] grid h-[49px] w-[49px] rotate-[11deg] place-items-center rounded-full border border-[#c38a4a] bg-[#f5e7cc] font-serif text-[14px] text-[#9a6437] shadow-sm">
        24
      </div>
      <div className="absolute bottom-[8px] left-[30px] h-[34px] w-[34px] rotate-[-18deg] rounded-full border border-[#d8c7a9] bg-[#f5ecdb]" />
    </div>
  );
}

export function SignIn() {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <AppLayout signedIn={false}>
      <section className="grid min-h-[calc(100dvh-172px)] items-center gap-12 py-8 lg:grid-cols-[1.08fr_0.92fr] lg:gap-16 lg:py-4">
        <div className="relative overflow-hidden rounded-[18px] border border-[#e5dac6] bg-[#f4eddf] px-7 py-9 sm:px-11 sm:py-12">
          <div className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full border border-[#d8c7a9]/60" />
          <div className="pointer-events-none absolute -right-8 -top-12 h-48 w-48 rounded-full border border-[#d8c7a9]/50" />
          <div className="relative">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-[#d9c9ad] bg-[#faf6ed] px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.17em] text-[#a24b4f]">
              <Sparkles size={13} strokeWidth={1.8} />
              A gentler way to learn
            </div>
            <h1 className="max-w-[540px] font-serif text-[42px] font-medium leading-[0.99] tracking-[-0.055em] text-[#173d31] sm:text-[58px]">
              Make room for
              <br />
              a little wonder.
            </h1>
            <p className="mt-5 max-w-[420px] text-[15px] leading-7 text-[#6f7d71]">
              Pick up where your next good habit begins. Twenty-four small steps, tucked into one
              lovely daily ritual.
            </p>
            <div className="my-5 sm:my-1">
              <CalendarKeepsake />
            </div>
            <div className="flex items-center gap-3 border-t border-[#dfd2bc] pt-5">
              <div className="flex -space-x-2">
                {["M", "J", "A"].map((initial, index) => (
                  <span
                    key={initial}
                    className={`grid h-8 w-8 place-items-center rounded-full border-2 border-[#f4eddf] font-serif text-xs ${
                      index === 0
                        ? "bg-[#d9c8a9] text-[#365744]"
                        : index === 1
                          ? "bg-[#c56b68] text-[#fff8eb]"
                          : "bg-[#71856f] text-[#fff8eb]"
                    }`}
                  >
                    {initial}
                  </span>
                ))}
              </div>
              <p className="text-[12px] text-[#6f7d71]">
                Made for curious minds and slow mornings
              </p>
            </div>
          </div>
        </div>

        <div className="mx-auto w-full max-w-[440px] py-2 lg:py-8">
          <p className="advent-flow__eyebrow">Welcome back</p>
          <h2 className="advent-flow__display !mt-2 !text-[39px] sm:!text-[46px]">
            Your next day
            <br />
            is waiting.
          </h2>
          <p className="advent-flow__body mt-4 max-w-[360px]">
            Sign in to return to your calendars and keep your learning ritual close.
          </p>

          <form className="mt-8 space-y-5" onSubmit={(event) => event.preventDefault()}>
            <label className="block">
              <span className="mb-2 block text-[12px] font-bold text-[#345b49]">Email address</span>
              <span className="flex h-[50px] items-center gap-3 rounded-[8px] border border-[#ded4c3] bg-[#fffdf8] px-4 transition focus-within:border-[#728d74] focus-within:ring-2 focus-within:ring-[#728d74]/15">
                <Mail size={17} strokeWidth={1.7} className="text-[#8a9586]" />
                <input
                  aria-label="Email address"
                  autoComplete="email"
                  className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-[#193b32] outline-none placeholder:text-[#a6a99d]"
                  placeholder="you@example.com"
                  type="email"
                />
              </span>
            </label>
            <label className="block">
              <span className="mb-2 block text-[12px] font-bold text-[#345b49]">Password</span>
              <span className="flex h-[50px] items-center gap-3 rounded-[8px] border border-[#ded4c3] bg-[#fffdf8] px-4 transition focus-within:border-[#728d74] focus-within:ring-2 focus-within:ring-[#728d74]/15">
                <LockKeyhole size={17} strokeWidth={1.7} className="text-[#8a9586]" />
                <input
                  aria-label="Password"
                  autoComplete="current-password"
                  className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-[#193b32] outline-none placeholder:text-[#a6a99d]"
                  placeholder="Enter your password"
                  type={showPassword ? "text" : "password"}
                />
                <button
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="grid h-8 w-8 place-items-center rounded-full text-[#889386] transition hover:bg-[#f1eadc] hover:text-[#345b49]"
                  onClick={() => setShowPassword((visible) => !visible)}
                  type="button"
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
            </label>

            <div className="flex items-center justify-between gap-4 pt-1">
              <label className="flex items-center gap-2 text-[12px] text-[#6f7d71]">
                <input
                  className="h-4 w-4 accent-[#285c49]"
                  type="checkbox"
                />
                Keep me signed in
              </label>
              <a
                className="text-[12px] font-bold text-[#a34c51] transition hover:text-[#7d343b]"
                href={dashboardRoute}
              >
                Forgot password?
              </a>
            </div>

            <a
              className="advent-flow__button w-full !rounded-[8px] !text-[14px] !text-[#fffdf8]"
              href={dashboardRoute}
            >
              Continue to my calendar
              <ArrowRight size={17} strokeWidth={1.9} />
            </a>
          </form>

          <p className="mt-6 text-center text-[13px] text-[#758174]">
            New to My Advent Calendar?{" "}
            <a className="font-bold text-[#285c49] underline decoration-[#b5c1ad] underline-offset-4 hover:text-[#173d31]" href={dashboardRoute}>
              Create an account
            </a>
          </p>
          <div className="mt-8 flex items-center gap-3 text-[11px] text-[#92978b]">
            <span className="h-px flex-1 bg-[#e4dccd]" />
            <span>One small step at a time</span>
            <span className="h-px flex-1 bg-[#e4dccd]" />
          </div>
        </div>
      </section>
    </AppLayout>
  );
}
