export type ManualChannel = "grab" | "lineman" | "store";
export type OrderChannel = ManualChannel | "online_menu";

export type ChannelStyle = {
  id: OrderChannel;
  label: string;
  dot: string;
  bg: string;
  tint: string;
  border: string;
  textOnBg: string;
  textOnTint: string;
};

// โทนสีช่องทางตามที่ร้านคุ้นตา: Grab เขียวเข้ม / LINE MAN เขียวสว่าง / หน้าร้าน น้ำตาลเข้ม
export const CHANNEL_STYLES: Record<OrderChannel, ChannelStyle> = {
  grab: {
    id: "grab",
    label: "Grab",
    dot: "🟢",
    bg: "#0F6B3D",
    tint: "#E6F4EC",
    border: "#0F6B3D",
    textOnBg: "#ffffff",
    textOnTint: "#0B4F2D",
  },
  lineman: {
    id: "lineman",
    label: "LINE MAN",
    dot: "💚",
    bg: "#16A34A",
    tint: "#ECFDF3",
    border: "#16A34A",
    textOnBg: "#ffffff",
    textOnTint: "#15803D",
  },
  store: {
    id: "store",
    label: "หน้าร้าน",
    dot: "🏠",
    bg: "#3A2A18",
    tint: "#F5ECE4",
    border: "#3A2A18",
    textOnBg: "#FCEFC0",
    textOnTint: "#3A2A18",
  },
  online_menu: {
    id: "online_menu",
    label: "เมนูออนไลน์",
    dot: "🟠",
    bg: "#C2410C",
    tint: "#FFF7ED",
    border: "#C2410C",
    textOnBg: "#ffffff",
    textOnTint: "#9A3412",
  },
};

export const MANUAL_CHANNEL_LIST: ManualChannel[] = ["grab", "lineman", "store"];

export function getChannelStyle(channel: string | null | undefined): ChannelStyle {
  if (channel === "grab") return CHANNEL_STYLES.grab;
  if (channel === "lineman") return CHANNEL_STYLES.lineman;
  if (channel === "store") return CHANNEL_STYLES.store;
  return CHANNEL_STYLES.online_menu;
}

export function isManualEditableChannel(
  channel: string | null | undefined,
  orderType: string | null | undefined
): boolean {
  return (
    channel === "grab" ||
    channel === "lineman" ||
    channel === "store" ||
    orderType === "manual"
  );
}
