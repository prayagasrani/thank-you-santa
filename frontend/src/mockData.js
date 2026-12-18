// Sample data for the mock backend. "Reset demo data" on the dashboard restores this.

function staff(id, name, role, order, wishes) {
  return {
    id,
    name,
    role,
    createdAt: order,
    status: 'open', // open | claimed | received
    claimedWishId: null,
    claimedBy: [], // resident ids (more than one = group gift)
    claimExpiresAt: null,
    labelCode: null,
    wishes: wishes.map(([item, price], i) => ({ id: `${id}-w${i + 1}`, item, price })),
  };
}

export const seedState = {
  event: {
    id: 'evt-1',
    name: 'Green Park Towers – Thank-You Santa 2026',
    giftDeadline: '2026-12-23',
    handoverDate: '2026-12-24',
    perFlatLimit: 1,
  },
  labelCounter: 0,
  residents: [
    { id: 'r-priya', name: 'Priya', flat: 'B-304', budget: 500 },
    { id: 'r-arjun', name: 'Arjun', flat: 'A-101', budget: 300 },
    { id: 'r-kavya', name: 'Kavya', flat: 'C-202', budget: 1000 },
    { id: 'r-rohan', name: 'Rohan', flat: 'A-204', budget: 300 },
    { id: 'r-neha', name: 'Neha', flat: 'B-102', budget: 1500 },
    { id: 'r-sameer', name: 'Sameer', flat: 'C-305', budget: 300 },
  ],
  staff: [
    staff('st-ramesh', 'Ramesh', 'Security (night shift)', 1, [
      ['Warm jacket, size L', 1200],
      ['Thermal flask', 500],
      ['Woollen gloves and cap', 300],
    ]),
    staff('st-sunita', 'Sunita', 'Housekeeping', 2, [
      ['Double blanket', 900],
      ['Woollen shawl', 700],
      ['Set of warm socks', 250],
    ]),
    staff('st-raju', 'Raju', 'Driver', 3, [
      ['School bag for his son (age 8)', 600],
      ['Leather gloves', 300],
    ]),
    staff('st-meena', 'Meena', 'Gardener', 4, [
      ['Woollen sweater, size M', 500],
      ['Small room heater', 1800],
    ]),
    staff('st-lakshmi', 'Lakshmi', 'Housekeeping', 5, [
      ['Thermal inner wear set', 650],
      ['Tea flask', 450],
    ]),
  ],
};
