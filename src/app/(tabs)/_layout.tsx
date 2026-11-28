import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router/js-tabs';

import { useStrings } from '@/ui/strings';
import { usePalette, type Palette } from '@/ui/theme';

type IconName = keyof typeof Ionicons.glyphMap;

function tabIcon(name: IconName, palette: Palette) {
  return function TabIcon({ focused, size }: { focused: boolean; size: number }) {
    return <Ionicons name={name} color={focused ? palette.primary : palette.mutedText} size={size} />;
  };
}

export default function TabsLayout() {
  const { tabs } = useStrings();
  const palette = usePalette();
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: palette.primary, tabBarInactiveTintColor: palette.mutedText }}>
      <Tabs.Screen
        name="index"
        options={{
          title: tabs.conversations,
          tabBarAccessibilityLabel: tabs.conversations,
          tabBarIcon: tabIcon('chatbubbles-outline', palette),
        }}
      />
      <Tabs.Screen
        name="device"
        options={{
          title: tabs.device,
          tabBarAccessibilityLabel: tabs.device,
          tabBarIcon: tabIcon('bluetooth-outline', palette),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: tabs.settings,
          tabBarAccessibilityLabel: tabs.settings,
          tabBarIcon: tabIcon('settings-outline', palette),
        }}
      />
    </Tabs>
  );
}
