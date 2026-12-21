/**
 * What kind of phone and connection an error came from, in a handful of
 * coarse values. Buckets, not exact numbers: they group issues, and they do
 * not single out a player.
 */
type Connection = { effectiveType?: string; saveData?: boolean };
type DeviceSource = {
  width: number;
  height: number;
  nav: { deviceMemory?: number; onLine?: boolean; connection?: Connection };
};

export function deviceTags(source: DeviceSource): Record<string, string> {
  const { width, height, nav } = source;
  const connection = nav.connection;
  return {
    screen_width: width < 360 ? "under-360" : width < 400 ? "360-399" : width < 600 ? "400-599" : "600-up",
    screen_height: height < 640 ? "under-640" : height < 760 ? "640-759" : "760-up",
    network: nav.onLine === false ? "offline" : (connection?.effectiveType ?? "unknown"),
    save_data: connection?.saveData ? "on" : "off",
    device_memory: nav.deviceMemory ? `${nav.deviceMemory}gb` : "unknown",
  };
}

export function currentDeviceTags(): Record<string, string> {
  return deviceTags({
    width: window.innerWidth,
    height: window.innerHeight,
    nav: navigator as DeviceSource["nav"],
  });
}
