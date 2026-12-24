import { fileTypeFromFile } from 'file-type'

export async function POST() {
  return Response.json(await fileTypeFromFile('small.png'))
}
