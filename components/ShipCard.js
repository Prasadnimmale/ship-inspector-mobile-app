import React from 'react';
import { View, Text, Image, TouchableOpacity, StyleSheet } from 'react-native';
import { FONT_FAMILY } from '../theme/typography';

export default function ShipCard({ ship, onPress }) {
  return (
    <TouchableOpacity style={styles.card} onPress={onPress} activeOpacity={0.85}>
      <Image source={ship.image} style={styles.image} resizeMode="cover" />
      <View style={styles.body}>
        <View style={styles.row}>
          <Text style={styles.name}>{ship.name}</Text>
          <View style={[styles.badge, badgeStyle(ship.status)]}>
            <Text style={[styles.badgeText, badgeTextStyle(ship.status)]}>{ship.status}</Text>
          </View>
        </View>
        <Text style={styles.sub}>{ship.imo}  •  {ship.type}</Text>
        <Text style={styles.sub}>{ship.port}  •  Due {ship.dueDate}</Text>
      </View>
    </TouchableOpacity>
  );
}

function badgeStyle(status) {
  if (status === 'Completed') return { backgroundColor: '#E3F7E9' };
  if (status === 'Pending') return { backgroundColor: '#FFF1D6' };
  return { backgroundColor: '#FFE3E3' };
}

function badgeTextStyle(status) {
  if (status === 'Completed') return { color: '#16A34A' };
  if (status === 'Pending') return { color: '#E8930C' };
  return { color: '#E5484D' };
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#E3EAFB', marginVertical: 8, overflow: 'hidden' },
  image: { width: '100%', height: 150 },
  body: { padding: 14 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  name: { fontFamily: FONT_FAMILY.bold, fontSize: 17, color: '#12233F' },
  sub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: '#5B6B85', marginTop: 3 },
  badge: { borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4 },
  pending: { backgroundColor: '#FFF4D6' },
  progress: { backgroundColor: '#E8F0FE' },
  badgeText: { fontFamily: FONT_FAMILY.bold, fontSize: 12, color: '#0B5CFF' },
});
