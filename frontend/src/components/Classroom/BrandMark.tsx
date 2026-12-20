import inkPlotMark from '../../assets/inkplot-mark.svg?no-inline'

/** The surrounding link supplies the name; the mark is decorative. */
export function BrandMark() {
  return <img className="brand-mark" src={inkPlotMark} alt="" width={32} height={32} />
}
