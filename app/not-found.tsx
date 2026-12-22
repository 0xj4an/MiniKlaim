import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="mk-title text-[1.75rem]">Not found</h1>
      <p className="text-sm text-mk-sub">
        We couldn&apos;t find that page.
      </p>
      <Link
        href="/"
        className="rounded-md bg-mk-deep px-4 py-2 text-sm font-semibold text-white hover:bg-mk-deep"
      >
        Go home
      </Link>
    </main>
  );
}
