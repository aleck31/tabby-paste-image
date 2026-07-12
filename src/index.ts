import { NgModule } from '@angular/core'
import { CommonModule } from '@angular/common'
import TabbyCoreModule from 'tabby-core'
import { TerminalDecorator } from 'tabby-terminal'
import { ImagePasteDecorator } from './decorator'

@NgModule({
    imports: [
        CommonModule,
        TabbyCoreModule,
    ],
    providers: [
        { provide: TerminalDecorator, useClass: ImagePasteDecorator, multi: true },
    ],
})
export default class ImagePasteModule { }
