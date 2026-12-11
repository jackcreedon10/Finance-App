import Svg, { Circle, G, Rect } from "react-native-svg";

/**
 * Settings gear drawn with SVG, so the app stays on Expo Go without another icon package.
 * holeColor should match whatever the gear sits on.
 */
export function GearIcon({ size = 20, color, holeColor }: { size?: number; color: string; holeColor: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no">
      <G fill={color}>
        {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
          <Rect key={deg} x={10.3} y={1.6} width={3.4} height={5} rx={1.2} transform={`rotate(${deg} 12 12)`} />
        ))}
        <Circle cx={12} cy={12} r={7} />
      </G>
      <Circle cx={12} cy={12} r={3} fill={holeColor} />
    </Svg>
  );
}
