import { networkInterfaces } from "node:os";

function priority(name: string) {
  if (/^(wi[- ]?fi|wireless|wlan|wlp|en0$)/i.test(name)) return 0;
  if (/^(ethernet|eth[0-9]|en[0-9]|enp)/i.test(name)) return 1;
  return 2;
}

export function addresses(
  nets: Record<
    string,
    { family: string; address: string; internal?: boolean }[] | undefined
  > = networkInterfaces(),
) {
  return [
    ...new Set(
      Object.entries(nets)
        .sort(([a], [b]) => priority(a) - priority(b))
        .flatMap(
          ([, ips]) =>
            ips
              ?.filter(
                (i) =>
                  i.family === "IPv4" &&
                  !i.internal &&
                  !i.address.startsWith("169.254."),
              )
              .map((i) => i.address) ?? [],
        ),
    ),
  ];
}
