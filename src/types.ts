export type PG = {
  id: string; name: string; area: string; city: string; distance: string;
  rent: number; deposit: number; gender: 'Women' | 'Men' | 'Co-living';
  roomType: string; food: boolean; verified: boolean; availableBeds: number;
  image: string; amenities: string[]; description: string;
}
export type ApplicationStatus = 'Applied' | 'Contacted' | 'Visit scheduled' | 'Accepted' | 'Allocated' | 'Rejected'
export type Application = { id: string; pgName: string; area: string; date: string; status: ApplicationStatus }
