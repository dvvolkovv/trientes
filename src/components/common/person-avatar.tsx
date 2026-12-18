import { avatarGradient, avatarInitial } from "@/lib/ui/avatar";

/**
 * Аватар человека — один на проект (слайс GZ).
 *
 * Снимок бывает с чужого хоста (Google, GitHub), поэтому обычный `<img>`: настраивать
 * загрузчик картинок Next под каждый такой хост незачем (та же оговорка, что в профиле).
 *
 * `ring` — тонкое кольцо состояния вокруг кружка: в списке группы им показан приход.
 * Цвета кольца задаёт вызывающий: цвет несёт смысл, и общего набора «состояний
 * человека» у проекта нет.
 */
export function PersonAvatar({
  image,
  name,
  login,
  size = 48,
  ring,
  className = "",
}: {
  image: string | null | undefined;
  name: string | null | undefined;
  login?: string | null;
  size?: number;
  ring?: string | null;
  className?: string;
}) {
  const initial = avatarInitial(name, login);
  const key = (login ?? name ?? initial).toString();
  const style: React.CSSProperties = {
    width: size,
    height: size,
    fontSize: Math.round(size * 0.36),
    ...(ring ? { boxShadow: `0 0 0 2px var(--color-bg), 0 0 0 4px ${ring}` } : null),
  };
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center overflow-hidden rounded-full font-bold text-white ${className}`}
      style={image ? style : { ...style, backgroundImage: avatarGradient(key) }}
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" className="h-full w-full object-cover" />
      ) : (
        initial
      )}
    </span>
  );
}
