import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

export default function Chart({ data }: { data: any[] }) {
  return <div className="chart-wrap"><ResponsiveContainer width="100%" height={250}>
    <BarChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
      <XAxis dataKey="name" tickLine={false} axisLine={false} />
      <YAxis tickLine={false} axisLine={false} />
      <Tooltip cursor={{ fill: "rgba(20, 184, 166, .08)" }} />
      <Bar dataKey="value" fill="#0f9f8f" radius={[6, 6, 0, 0]} />
    </BarChart>
  </ResponsiveContainer></div>
}
