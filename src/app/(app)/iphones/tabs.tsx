import { NavLink } from "@/components/nav-link";
import { can } from "@/lib/auth";
import { MarketTabs } from "../market/tabs";

type U = { role: Parameters<typeof can>[0]["role"]; perms?: readonly string[] };

/** Вкладки раздела «Новые iPhone». Всё, кроме прайса, — только для руководителя (право iphonesAdmin). */
export function IphoneTabs({ user }: { user: U }) {
  if (!can(user, "iphonesAdmin")) return <MarketTabs user={user} />;
  const tabs = [
    { href: "/iphones", label: "Прайс", exact: true },
    { href: "/iphones/settings", label: "Наценка и плюшки" },
    { href: "/iphones/suppliers", label: "Поставщики" },
    { href: "/iphones/telegram", label: "Telegram" },
  ];
  return (
    <>
      <MarketTabs user={user} />
      <div className="tabbar mb-4 flex-wrap">
      {tabs.map((t) => (
        <NavLink key={t.href} href={t.href} exact={t.exact}>
          {t.label}
        </NavLink>
      ))}
      </div>
    </>
  );
}
